import { notifyEpgDataChanged } from './epg-data-change';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import { waitForTitleCapture } from '@iptvnator/playback/overlay-title';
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
const TEST_READ_RETRY_DELAY_MS = 2_000;
const SCAN_PROGRESS_CHANNEL = 'OVERLAY_TITLE_SCAN_PROGRESS';

/**
 * Daily background scan that reads burned-in on-screen titles from channels
 * without EPG data. Each stream opens in a hidden capture window (created
 * per scan, destroyed after), the main process OCRs the returned frame bands
 * and stores stable titles into the synthetic EPG source.
 */
export class OverlayTitleScanner {
    private running = false;
    private enabled = true;
    private abort: AbortController | undefined;
    /**
     * Cancellation is a generation counter, not a flag: each queued start
     * captures its generation, so a cancel invalidates both the running
     * scan and every queued one (a flag would be reset by the next start).
     */
    private cancelGeneration = 0;
    private operationId = '';
    private window: BrowserWindow | undefined;
    /** Captures are exclusive: the hidden page serves one stream at a time. */
    private captures: Promise<unknown> = Promise.resolve();
    /** Starts chain so a second playlist's scan waits, not fails. */
    private queued: Promise<void> = Promise.resolve();

    constructor(
        private readonly openDatabase: () => Promise<AppDatabase>,
        private readonly ocr = new OverlayOcrRunner(
            LOWER_LEFT_BAND_PROFILE.filters.minConfidence,
        ),
        private readonly profile: OverlayTitleProfile = LOWER_LEFT_BAND_PROFILE,
        private readonly createTestOcr = (minConfidence: number) => new OverlayOcrRunner(minConfidence),
    ) {}

    get isRunning(): boolean {
        return this.running;
    }

    cancel(): void {
        this.cancelGeneration++;
        this.abort?.abort();
        this.window?.destroy();
    }

    /** Global EPG opt-out is acknowledged only after all queued writers settle. */
    async setEnabled(enabled: boolean): Promise<void> {
        this.enabled = enabled;
        if (!enabled) {
            this.cancel();
            await this.queued.catch(() => undefined);
        }
    }

    async start(
        payload: OverlayTitleScanPayload,
        sender: Electron.WebContents,
    ): Promise<{ started: boolean; reason?: string }> {
        if (!this.enabled) return { started: false, reason: 'epg-disabled' };
        // Queue behind any running scan instead of rejecting: the caller has
        // already marked the playlist as scanned for today, so a rejection
        // would silently skip it for the day. Awaiting the queued turn also
        // means the IPC reply lands after the scan, so the renderer's
        // per-playlist loop serializes instead of racing ahead. The
        // generation is captured at enqueue time: a cancel or disable that
        // lands while this request waits must discard it, not let it start.
        const generation = this.cancelGeneration;
        const turn = this.queued
            .catch(() => undefined)
            .then(() => {
                if (generation !== this.cancelGeneration) {
                    return { started: false, reason: 'cancelled' };
                }
                return this.startNow(payload, sender, generation);
            });
        this.queued = turn.then(() => undefined, () => undefined);
        return turn;
    }

    private async startNow(
        payload: OverlayTitleScanPayload,
        sender: Electron.WebContents,
        generation: number,
    ): Promise<{ started: boolean; reason?: string }> {
        if (!this.enabled) return { started: false, reason: 'epg-disabled' };
        if (this.running) {
            return { started: false, reason: 'scan-already-running' };
        }
        const candidates = payload.channels.filter(
            (c) => c.channelKey && c.streamUrl,
        );
        // Channels already covered by a real guide are skipped (see
        // SyntheticEpgWriter.coveredChannelKeys); scanned channels re-read
        // every day so a changed title is picked up. A database failure
        // scans everything — writeTitle then refreshes the rows it touches.
        let channels = candidates;
        try {
            const writer = new SyntheticEpgWriter(await this.openDatabase());
            const covered = await writer.coveredChannelKeys(
                candidates.map((c) => ({
                    channelKey: c.channelKey,
                    displayName: c.displayName,
                    epgChannelId: c.epgChannelId,
                })),
                new Date().toISOString(),
            );
            channels = candidates.filter((c) => !covered.has(c.channelKey));
        } catch {
            channels = candidates;
        }
        if (generation !== this.cancelGeneration) return { started: false, reason: 'cancelled' };
        if (channels.length === 0) {
            return { started: false, reason: 'no-channels' };
        }
        this.running = true;
        this.operationId = `overlay-scan-${Date.now()}`;
        try {
            await this.run(
                channels,
                payload,
                sender,
                resolveProfile(payload.profile, this.profile),
                generation,
            );
        } finally {
            this.running = false;
        }
        return { started: true };
    }

    /**
     * Capture one frame for the crop configurator: returns the whole frame
     * (downscaled, unprocessed) so the crop rectangle the user draws maps
     * 1:1 to the full-frame fractions the scan applies, without touching
     * scan state. The hidden window is reused so repeated previews stay
     * quick.
     */
    async previewFrame(
        channel: OverlayTitleScanChannel,
        profile: OverlayTitleProfile,
    ): Promise<{ image: string; width: number; height: number }> {
        const window = await openCaptureWindow();
        try {
            const frames = await this.serialize(() =>
                requestFrames(
                    window.webContents,
                    channel,
                    profile,
                    'full',
                ),
            );
            if (frames === 'open-failed') {
                throw new Error('stream could not be opened');
            }
            const frame = frames[0];
            const gray = toGrayFrame(frame.data, frame.width, frame.height);
            return {
                image: toBase64Png(gray),
                width: gray.width,
                height: gray.height,
            };
        } finally {
            window.destroy();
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
        const window = await openCaptureWindow();
        const ocr = this.createTestOcr(profile.filters.minConfidence);
        try {
            let image = '';
            for (let attempt = 0; attempt < MAX_SCAN_ATTEMPTS; attempt++) {
                const frames = await this.serialize(() =>
                    requestFrames(window.webContents, channel, profile),
                );
                if (frames === 'open-failed') {
                    throw new Error('stream could not be opened');
                }
                const reads: string[] = [];
                image = '';
                for (const frame of frames) {
                    const gray = toGrayFrame(frame.data, frame.width, frame.height);
                    const binarized = binarizeFrame(gray, profile.binarize);
                    if (!image) image = toBase64Png(binarized);
                    const words = await ocr.recognize(binarized);
                    const title = assembleTitle(words, profile.filters);
                    if (title) reads.push(title);
                }
                const title = agreeOnTitle(reads, profile.stability.minAgree);
                if (title) return { title, image };
                // A fresh live frame after a pause can escape a bright scene
                // or changing background. Agreement never carries across attempts.
                if (attempt + 1 < MAX_SCAN_ATTEMPTS) {
                    await new Promise((resolve) => setTimeout(resolve, TEST_READ_RETRY_DELAY_MS));
                }
            }
            return { title: null, image };
        } finally {
            window.destroy();
            await ocr.dispose();
        }
    }

    /** Chain a capture onto the serialized capture queue. */
    private serialize<T>(capture: () => Promise<T>): Promise<T> {
        const next = this.captures.then(capture, capture);
        this.captures = next.catch(() => undefined);
        return next;
    }

    private async run(
        channels: readonly OverlayTitleScanChannel[],
        payload: OverlayTitleScanPayload,
        sender: Electron.WebContents,
        profile: OverlayTitleProfile,
        generation: number,
    ): Promise<void> {
        /** True when this run's generation was cancelled (or superseded). */
        const cancelled = () => this.cancelGeneration !== generation;
        const abort = this.abort = new AbortController();
        const progress = {
            scanned: 0,
            detected: 0,
            unreadable: 0,
            failed: 0,
        };
        const total = channels.length;
        const queue = new OverlayTitleScanQueue(channels, MAX_SCAN_ATTEMPTS);
        let writer: SyntheticEpgWriter | undefined;
        // The hidden window keeps `window-all-closed` from firing, so the
        // app would outlive its visible windows mid-scan: stop the scan and
        // drop the capture window when the owner goes away.
        const onOwnerGone = (): void => {
            this.cancel();
            this.window?.destroy();
            this.window = undefined;
        };
        sender.once('destroyed', onOwnerGone);
        try {
            this.window = await openCaptureWindow();
            writer = new SyntheticEpgWriter(await this.openDatabase());
            const byKey = new Map(
                channels.map((c) => [c.channelKey, c] as const),
            );

            sendProgress(sender, this.operationId, total, {
                ...progress,
                done: false,
            });

            for (
                let channel = queue.next();
                channel !== undefined && !cancelled();
                channel = queue.next()
            ) {
                const full = byKey.get(channel.channelKey);
                if (!full) continue;
                const outcome = await this.scanChannel(full, profile, abort.signal);
                if (cancelled()) break;
                if (outcome === 'unreadable' && queue.retry(channel)) {
                    // Silent retry: attempts are not channel outcomes, so
                    // `scanned` stays comparable to `total`.
                    continue;
                }
                progress.scanned++;
                if (outcome === 'unreadable') {
                    progress.unreadable++;
                } else if (outcome === 'failed') {
                    progress.failed++;
                } else {
                    progress.detected++;
                    const capturedAt = Date.now();
                    await writer.writeTitle({
                        channelKey: channel.channelKey,
                        displayName: channel.displayName,
                        title: outcome,
                        startIso: new Date(capturedAt).toISOString(),
                        stopIso: new Date(
                            capturedAt +
                                SYNTHETIC_PROGRAM_WINDOW_HOURS * 3_600_000,
                        ).toISOString(),
                        playlistId: payload.playlistId,
                    });
                    notifyEpgDataChanged();
                }
                // Every final outcome reports: a scan whose streams all
                // fail must still surface progress to the settings UI.
                sendProgress(sender, this.operationId, total, {
                    ...progress,
                    done: false,
                    currentTitle:
                        outcome !== 'unreadable' && outcome !== 'failed'
                            ? outcome
                            : null,
                });
            }
            sendProgress(sender, this.operationId, total, {
                ...progress,
                done: true,
                cancelled: cancelled(),
            });
        } catch (error) {
            console.warn(
                'On-screen title scan aborted:',
                redactSensitiveData(error),
            );
            sendProgress(sender, this.operationId, total, {
                ...progress,
                done: true,
            });
        } finally {
            sender.removeListener('destroyed', onOwnerGone);
            this.running = false;
            this.abort = undefined;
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
        profile: OverlayTitleProfile,
        signal: AbortSignal,
    ): Promise<string | 'unreadable' | 'failed'> {
        const contents = this.window?.webContents;
        if (!contents) return 'failed';
        const frames = await this.serialize(() =>
            requestFrames(contents, channel, profile),
        );
        if (frames === 'open-failed' || signal.aborted) return 'failed';
        const reads: string[] = [];
        for (const frame of frames) {
            const gray = toGrayFrame(frame.data, frame.width, frame.height);
            const words = await waitForTitleCapture(this.ocr.recognize(
                binarizeFrame(gray, profile.binarize),
            ), signal);
            if (!words || signal.aborted) return 'failed';
            const title = assembleTitle(words, profile.filters);
            if (title) reads.push(title);
        }
        // A failed stability vote is an unreadable frame, not a title: null
        // must never reach the non-null title write.
        return (
            agreeOnTitle(reads, profile.stability.minAgree) ?? 'unreadable'
        );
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

/**
 * Validates the renderer-supplied profile before a scan uses it. Only the
 * crop geometry and upscale factor are trusted from persistence; filters and
 * the stability rule stay at the shipped defaults so a corrupted profile
 * cannot disable the stability vote.
 */
export const resolveProfile = (
    raw: unknown,
    fallback: OverlayTitleProfile,
): OverlayTitleProfile => {
    if (!raw || typeof raw !== 'object') return fallback;
    const crop = (raw as { crop?: Record<string, unknown> }).crop;
    if (!crop || typeof crop !== 'object') return fallback;
    const frac = (value: unknown): number | null =>
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1
            ? value
            : null;
    const xFrac = frac(crop.xFrac);
    const yFrac = frac(crop.yFrac);
    const wFrac = frac(crop.wFrac);
    const hFrac = frac(crop.hFrac);
    if (xFrac === null || yFrac === null || wFrac === null || hFrac === null) {
        return fallback;
    }
    if (xFrac + wFrac > 1 || yFrac + hFrac > 1) return fallback;
    const scale = (raw as { scale?: unknown }).scale;
    return {
        ...fallback,
        crop: { xFrac, yFrac, wFrac, hFrac },
        scale:
            typeof scale === 'number' && scale >= 1 && scale <= 8
                ? scale
                : fallback.scale,
    };
};

const toBase64Png = (frame: GrayFrame): string =>
    `data:image/png;base64,${grayFrameToPng(frame).toString('base64')}`;
