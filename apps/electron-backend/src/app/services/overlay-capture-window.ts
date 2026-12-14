import path from 'node:path';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import { randomUUID } from 'node:crypto';
import { installCaptureHeaders } from './overlay-capture-headers';
import { BrowserWindow, ipcMain } from 'electron';
import type { OverlayTitleProfile } from '@iptvnator/playback/overlay-title';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';

const CHANNEL_TIMEOUT_MS = 90_000;
const CAPTURE_REQUEST_CHANNEL = 'OVERLAY_CAPTURE_REQUEST';
const CAPTURE_RESPONSE_CHANNEL = 'OVERLAY_CAPTURE_FRAMES';
export const OVERLAY_TITLE_CAPTURE_FRAME = 'OVERLAY_TITLE_CAPTURE_FRAME';

export interface CapturedFrame {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
}

/** Sends one capture request and collects the profile's frame band. */
export function requestFrames(
    contents: Electron.WebContents,
    channel: OverlayTitleScanChannel,
    profile: OverlayTitleProfile,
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
                    'capture-play-failed', 'capture-frame-timeout',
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
        contents.send(CAPTURE_REQUEST_CHANNEL, {
            requestId,
            streamUrl: channel.streamUrl,
            userAgent: channel.userAgent ?? null,
            referer: channel.referer ?? null,
            origin: channel.origin ?? null,
            profile,
            mode,
        });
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
        }
        return requestFrames(
            captureWindow.webContents,
            request.channel,
            request.profile,
            request.mode ?? 'band'
        );
    });
}

