import path from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import type {
    OverlayTitleProfile,
} from '@iptvnator/playback/overlay-title';
import {
    LOWER_LEFT_BAND_PROFILE,
    agreeOnTitle,
    binarizeFrame,
    toGrayFrame,
} from '@iptvnator/playback/overlay-title';
import type {
    OverlayTitleScanChannel,
    OverlayTitleScanPayload,
    OverlayTitleScanProgress,
} from '@iptvnator/shared/interfaces';
import { SYNTHETIC_PROGRAM_WINDOW_HOURS } from '@iptvnator/shared/interfaces';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import {
    OverlayTitleScanQueue,
    assembleTitle,
} from './overlay-title-scan-queue';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import type { AppDatabase } from '../database/database.types';

const CHANNEL_TIMEOUT_MS = 90_000;
const MAX_SCAN_ATTEMPTS = 3;
const SCAN_PROGRESS_CHANNEL = 'OVERLAY_TITLE_SCAN_PROGRESS';
const CAPTURE_REQUEST_CHANNEL = 'OVERLAY_CAPTURE_REQUEST';
const CAPTURE_RESPONSE_CHANNEL = 'OVERLAY_CAPTURE_FRAMES';

/**
 * Daily background scan that reads burned-in on-screen titles from channels
 * without EPG data. Each stream opens in a hidden capture window (created
 * per scan, destroyed after), the main process OCRs the returned frame bands
 * and stores stable titles into the synthetic EPG source.
 */
export class OverlayTitleScanner {
    private running = false;
    private cancelled = false;
    private operationId = '';
    private window: BrowserWindow | undefined;

    constructor(
        private readonly openDatabase: () => Promise<AppDatabase>,
        private readonly ocr = new OverlayOcrRunner(
            LOWER_LEFT_BAND_PROFILE.filters.minConfidence,
        ),
        private readonly profile: OverlayTitleProfile = LOWER_LEFT_BAND_PROFILE,
    ) {}

    get isRunning(): boolean {
        return this.running;
    }

    cancel(): void {
        this.cancelled = true;
    }

    async start(
        payload: OverlayTitleScanPayload,
        sender: Electron.WebContents,
    ): Promise<{ started: boolean; reason?: string }> {
        if (this.running) {
            return { started: false, reason: 'scan-already-running' };
        }
        const channels = payload.channels.filter(
            (c) => c.channelKey && c.streamUrl,
        );
        if (channels.length === 0) {
            return { started: false, reason: 'no-channels' };
        }
        this.running = true;
        this.cancelled = false;
        this.operationId = `overlay-scan-${Date.now()}`;
        void this.run(channels, payload, sender);
        return { started: true };
    }

    private async run(
        channels: readonly OverlayTitleScanChannel[],
        payload: OverlayTitleScanPayload,
        sender: Electron.WebContents,
    ): Promise<void> {
        const progress = {
            scanned: 0,
            detected: 0,
            unreadable: 0,
            failed: 0,
        };
        const total = channels.length;
        const queue = new OverlayTitleScanQueue(channels, MAX_SCAN_ATTEMPTS);
        let writer: SyntheticEpgWriter | undefined;
        try {
            this.window = await openCaptureWindow(this.profile);
            writer = new SyntheticEpgWriter(await this.openDatabase());
            const byKey = new Map(
                channels.map((c) => [c.channelKey, c] as const),
            );

            for (
                let channel = queue.next();
                channel !== undefined && !this.cancelled;
                channel = queue.next()
            ) {
                const full = byKey.get(channel.channelKey);
                if (!full) continue;
                const outcome = await this.scanChannel(full);
                progress.scanned++;
                if (outcome === 'unreadable') {
                    progress.unreadable++;
                    queue.retry(channel);
                    continue;
                }
                if (outcome === 'failed') {
                    progress.failed++;
                    continue;
                }
                progress.detected++;
                await writer.writeTitle({
                    channelKey: channel.channelKey,
                    displayName: channel.displayName,
                    title: outcome,
                    startIso: localIso(new Date()),
                    stopIso: localIso(
                        new Date(
                            Date.now() +
                                SYNTHETIC_PROGRAM_WINDOW_HOURS * 3_600_000,
                        ),
                    ),
                    playlistId: payload.playlistId,
                });
                sendProgress(sender, this.operationId, total, {
                    ...progress,
                    done: false,
                    currentTitle: outcome,
                });
            }
            sendProgress(sender, this.operationId, total, {
                ...progress,
                done: true,
                cancelled: this.cancelled,
            });
        } catch (error) {
            console.warn(
                'On-screen title scan aborted:',
                error instanceof Error ? error.message : error,
            );
            sendProgress(sender, this.operationId, total, {
                ...progress,
                done: true,
            });
        } finally {
            this.running = false;
            this.window?.destroy();
            this.window = undefined;
            await this.ocr.dispose();
        }
    }

    /**
     * Opens one stream, grabs the profile's number of frames, and applies
     * the stability vote. 'unreadable' streams are retried later the same
     * day; the title holds, so a later read is still correct.
     */
    private async scanChannel(
        channel: OverlayTitleScanChannel,
    ): Promise<string | 'unreadable' | 'failed'> {
        const contents = this.window?.webContents;
        if (!contents) return 'failed';
        const frames = await requestFrames(contents, channel, this.profile);
        if (frames === 'open-failed') return 'failed';
        const reads: string[] = [];
        for (const frame of frames) {
            const gray = toGrayFrame(frame.data, frame.width, frame.height);
            const words = await this.ocr.recognize(
                binarizeFrame(gray, this.profile.binarize),
            );
            const title = assembleTitle(words, this.profile.filters);
            if (title) reads.push(title);
        }
        return agreeOnTitle(reads, this.profile.stability.minAgree);
    }
}

interface CapturedFrame {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
}

/** Sends one capture request and collects the profile's frame band. */
function requestFrames(
    contents: Electron.WebContents,
    channel: OverlayTitleScanChannel,
    profile: OverlayTitleProfile,
): Promise<readonly CapturedFrame[] | 'open-failed'> {
    void profile;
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
        });
    });
}

async function openCaptureWindow(
    profile: OverlayTitleProfile,
): Promise<BrowserWindow> {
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
    await win.loadFile(path.join(__dirname, 'overlay-capture/index.html'), {
        search: `?profile=${encodeURIComponent(JSON.stringify(profile))}`,
    });
    return win;
}

function sendProgress(
    sender: Electron.WebContents,
    operationId: string,
    total: number,
    partial: Omit<OverlayTitleScanProgress, 'operationId' | 'total'>,
): void {
    if (!sender.isDestroyed()) {
        sender.send(SCAN_PROGRESS_CHANNEL, {
            operationId,
            total,
            ...partial,
        } satisfies OverlayTitleScanProgress);
    }
}

/** Local wall-clock ISO; synthetic entries use the uncorrected clock. */
export function localIso(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
            date.getDate(),
        )}` +
        `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
            date.getSeconds(),
        )}`
    );
}
