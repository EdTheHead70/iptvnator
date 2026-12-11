import { BrowserWindow } from 'electron';
import type {
    GrayFrame,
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
import { OverlayOcrRunner, grayFrameToPng } from './overlay-ocr-runner';
import {
    OverlayTitleScanQueue,
    assembleTitle,
} from './overlay-title-scan-queue';
import {
    openCaptureWindow,
    requestFrames,
} from './overlay-capture-window';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import type { AppDatabase } from '../database/database.types';


const MAX_SCAN_ATTEMPTS = 3;
const SCAN_PROGRESS_CHANNEL = 'OVERLAY_TITLE_SCAN_PROGRESS';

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
        const candidates = payload.channels.filter(
            (c) => c.channelKey && c.streamUrl,
        );
        // Channels whose synthetic window still holds are skipped: the
        // stored title stays correct for the day, so re-reading the stream
        // would only burn bandwidth. A database failure scans everything —
        // writeTitle then refreshes the rows it touches.
        let channels = candidates;
        try {
            const writer = new SyntheticEpgWriter(await this.openDatabase());
            const covered = await writer.coveredChannelKeys(
                candidates.map((c) => c.channelKey),
                new Date().toISOString(),
            );
            channels = candidates.filter((c) => !covered.has(c.channelKey));
        } catch {
            channels = candidates;
        }
        if (channels.length === 0) {
            return { started: false, reason: 'no-channels' };
        }
        this.running = true;
        this.cancelled = false;
        this.operationId = `overlay-scan-${Date.now()}`;
        void this.run(channels, payload, sender);
        return { started: true };
    }

    /**
     * Capture one frame for the crop configurator: returns the band under
     * the given profile as a base64 PNG, without touching scan state. The
     * hidden window is reused so repeated previews stay quick.
     */
    async previewFrame(
        channel: OverlayTitleScanChannel,
        profile: OverlayTitleProfile,
    ): Promise<{ image: string; width: number; height: number }> {
        const wasRunning = this.running;
        const window = wasRunning ? this.window : await openCaptureWindow();
        try {
            const frames = await requestFrames(
                window.webContents,
                channel,
                profile,
            );
            if (frames === 'open-failed') {
                throw new Error('stream could not be opened');
            }
            const frame = frames[0];
            const gray = toGrayFrame(frame.data, frame.width, frame.height);
            const binarized = binarizeFrame(gray, profile.binarize);
            return {
                image: toBase64Png(binarized),
                width: binarized.width,
                height: binarized.height,
            };
        } finally {
            if (!wasRunning) {
                window.destroy();
            }
        }
    }

    /**
     * Full test read for the configurator: fresh frames under the given
     * profile, OCR and the stability vote applied, no writes.
     */
    async testRead(
        channel: OverlayTitleScanChannel,
        profile: OverlayTitleProfile,
    ): Promise<{ title: string | null; image: string }> {
        const wasRunning = this.running;
        const window = wasRunning ? this.window : await openCaptureWindow();
        try {
            const frames = await requestFrames(window.webContents, channel, profile);
            if (frames === 'open-failed') {
                throw new Error('stream could not be opened');
            }
            const reads: string[] = [];
            let image = '';
            for (const frame of frames) {
                const gray = toGrayFrame(frame.data, frame.width, frame.height);
                const binarized = binarizeFrame(gray, profile.binarize);
                if (!image) {
                    image = toBase64Png(binarized);
                }
                const words = await this.ocr.recognize(binarized);
                const title = assembleTitle(words, profile.filters);
                if (title) reads.push(title);
            }
            return {
                title: agreeOnTitle(reads, profile.stability.minAgree),
                image,
            };
        } finally {
            if (!wasRunning) {
                window.destroy();
            }
        }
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
            this.window = await openCaptureWindow();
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

const toBase64Png = (frame: GrayFrame): string =>
    `data:image/png;base64,${grayFrameToPng(frame).toString('base64')}`;
