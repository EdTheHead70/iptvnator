import path from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import type { OverlayTitleProfile } from '@iptvnator/playback/overlay-title';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';

const CHANNEL_TIMEOUT_MS = 90_000;
const CAPTURE_REQUEST_CHANNEL = 'OVERLAY_CAPTURE_REQUEST';
const CAPTURE_RESPONSE_CHANNEL = 'OVERLAY_CAPTURE_FRAMES';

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
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            cleanup();
            resolve('open-failed');
        }, CHANNEL_TIMEOUT_MS);
        const onFrames = (
            _event: Electron.IpcMainEvent,
            reply: { frames?: CapturedFrame[]; error?: string },
        ) => {
            cleanup();
            if (reply.error || !reply.frames?.length) resolve('open-failed');
            else resolve(reply.frames);
        };
        const cleanup = () => {
            clearTimeout(timer);
            ipcMain.removeListener(
                CAPTURE_RESPONSE_CHANNEL,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                onFrames as any,
            );
        };
        ipcMain.on(CAPTURE_RESPONSE_CHANNEL, onFrames);
        contents.send(CAPTURE_REQUEST_CHANNEL, {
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
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, 'overlay-capture/preload.js'),
        },
    });
    await win.loadFile(path.join(__dirname, 'overlay-capture/index.html'));
    return win;
}

