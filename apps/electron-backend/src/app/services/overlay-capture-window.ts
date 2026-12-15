import path from 'node:path';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import { randomUUID } from 'node:crypto';
import { installCaptureHeaders } from './overlay-capture-headers';
import { BrowserWindow, ipcMain } from 'electron';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';

const CHANNEL_TIMEOUT_MS = 90_000;
const CAPTURE_REQUEST_CHANNEL = 'OVERLAY_CAPTURE_REQUEST';
const CAPTURE_RESPONSE_CHANNEL = 'OVERLAY_CAPTURE_FRAMES';
export const OVERLAY_TITLE_CAPTURE_FRAME = 'OVERLAY_TITLE_CAPTURE_FRAME';
const DEFAULT_CAPTURE_PROFILE = {
    id: 'default',
    crop: { xFrac: 0.22, yFrac: 0.08, wFrac: 0.55, hFrac: 0.12 },
    scale: 3,
    stability: { grabs: 3, grabDelayMs: 250 },
};

function normalizeCaptureProfile(profile: unknown): typeof DEFAULT_CAPTURE_PROFILE {
    const value = profile && typeof profile === 'object' ? profile as Record<string, unknown> : {};
    const regions = value.regions && typeof value.regions === 'object' ? value.regions as Record<string, unknown> : {};
    const titleRegion = regions.title && typeof regions.title === 'object' ? regions.title as Record<string, unknown> : {};
    const crop = Object.keys(titleRegion).length > 0
        ? titleRegion
        : value.crop && typeof value.crop === 'object'
          ? value.crop as Record<string, unknown>
          : {};
    const number = (candidate: unknown, fallback: number) => typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : fallback;
    return {
        id: typeof value.id === 'string' ? value.id : DEFAULT_CAPTURE_PROFILE.id,
        crop: {
            xFrac: number(crop.xFrac, DEFAULT_CAPTURE_PROFILE.crop.xFrac),
            yFrac: number(crop.yFrac, DEFAULT_CAPTURE_PROFILE.crop.yFrac),
            wFrac: number(crop.wFrac, DEFAULT_CAPTURE_PROFILE.crop.wFrac),
            hFrac: number(crop.hFrac, DEFAULT_CAPTURE_PROFILE.crop.hFrac),
        },
        scale: number(value.scale, 10),
        stability: {
            grabs: Math.max(1, Math.min(5, number((value.stability as Record<string, unknown> | undefined)?.grabs, 3))),
            grabDelayMs: Math.max(0, Math.min(2000, number((value.stability as Record<string, unknown> | undefined)?.grabDelayMs, 250))),
        },
    };
}

export interface CapturedFrame {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
}

/** Sends one capture request and collects the profile's frame band. */
export function requestFrames(
    contents: Electron.WebContents,
    channel: OverlayTitleScanChannel,
    profile: unknown,
    mode: 'band' | 'full' = 'band',
): Promise<readonly CapturedFrame[] | 'open-failed'> {
    if (contents.isDestroyed()) return Promise.resolve('open-failed');
    const url = new URL(channel.streamUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return Promise.resolve('open-failed');
    const requestId = randomUUID();
    const clearHeaders = installCaptureHeaders(contents, channel);
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            cleanup();
            resolve('open-failed');
        }, CHANNEL_TIMEOUT_MS);
        const onFrames = (
            event: Electron.IpcMainEvent,
            reply: { requestId?: string; frames?: CapturedFrame[]; error?: string },
        ) => {
            if (event.sender.id !== contents.id || reply.requestId !== requestId) return;
            cleanup();
            if (reply.error || !reply.frames?.length) {
                // Allowlisted codes only: capture errors can otherwise contain provider URLs.
                const code = [
                    'capture-access-denied', 'capture-decode-failed',
                    'capture-format-unsupported', 'capture-stream-load-failed',
                    'capture-play-failed', 'capture-frame-timeout', 'capture-cancelled',
                ].includes(reply.error ?? '') ? reply.error : 'capture-frame-transfer-failed';
                console.warn('[title-capture]', redactSensitiveData({ code }));
                resolve('open-failed');
            }
            else resolve(reply.frames);
        };
        const onDestroyed = () => { cleanup(); resolve('open-failed'); };
        contents.once('destroyed', onDestroyed);
        const cleanup = () => {
            clearHeaders();
            contents.removeListener('destroyed', onDestroyed);
            clearTimeout(timer);
            ipcMain.removeListener(
                CAPTURE_RESPONSE_CHANNEL,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                onFrames as any,
            );
        };
        ipcMain.on(CAPTURE_RESPONSE_CHANNEL, onFrames);
        try {
            if (contents.isDestroyed()) {
                cleanup();
                resolve('open-failed');
                return;
            }
            contents.send(CAPTURE_REQUEST_CHANNEL, {
                requestId,
                streamUrl: channel.streamUrl,
                userAgent: channel.userAgent ?? null,
                referer: channel.referer ?? null,
                origin: channel.origin ?? null,
                profile: normalizeCaptureProfile(profile),
                mode,
            });
        } catch (error) {
            cleanup();
            if (!String(error).includes('Object has been destroyed')) {
                console.warn('[title-capture] request failed');
            }
            resolve('open-failed');
        }
    });
}

export async function openCaptureWindow(): Promise<BrowserWindow> {
    const win = new BrowserWindow({
        show: false,
        webPreferences: {
            backgroundThrottling: false,
            partition: 'overlay-title-capture',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, 'overlay-capture/preload.js'),
        },
    });
    await win.loadFile(path.join(__dirname, 'overlay-capture/index.html'));
    return win;
}

let captureWindow: BrowserWindow | null = null;

export function registerOverlayCaptureHandler(): void {
    ipcMain.handle(OVERLAY_TITLE_CAPTURE_FRAME, async (_event, request) => {
        if (!captureWindow || captureWindow.isDestroyed()) {
            captureWindow = await openCaptureWindow();
            captureWindow.on('closed', () => {
                captureWindow = null;
            });
        }
        const result = await requestFrames(
            captureWindow.webContents,
            request.channel,
            request.profile,
            request.mode ?? 'band'
        );
        if (result !== 'open-failed') return result;
        if (captureWindow && !captureWindow.isDestroyed()) captureWindow.destroy();
        captureWindow = await openCaptureWindow();
        captureWindow.on('closed', () => { captureWindow = null; });
        return requestFrames(captureWindow.webContents, request.channel, request.profile, request.mode ?? 'band');
    });
}

