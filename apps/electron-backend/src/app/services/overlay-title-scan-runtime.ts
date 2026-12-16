import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import { OverlayTitleScanService } from './overlay-title-scan.service';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import { openCaptureWindow, requestFrames } from './overlay-capture-window';
import { epgWorkerService } from '../events/epg-worker.service';

const CAPTURE_FAILURE = 'capture-failure';

/** Builds the production scanner while keeping capture/OCR testable. */
export async function createOverlayTitleScanService(): Promise<OverlayTitleScanService> {
    let capture = await openCaptureWindow();
    const ocr = new OverlayOcrRunner(50);
    const frames = {
        read: async (channel: OverlayTitleScanChannel, _signal: AbortSignal, profile?: unknown): Promise<unknown> => {
            let result: Awaited<ReturnType<typeof requestFrames>>;
            try {
                result = await requestFrames(capture.webContents, channel, profile);
            } catch {
                result = 'open-failed';
            }
            if (result === 'open-failed') {
                try {
                    if (!capture.isDestroyed()) capture.destroy();
                    capture = await openCaptureWindow();
                    result = await requestFrames(capture.webContents, channel, profile);
                } catch {
                    // The window may disappear during recreation; report an
                    // unreadable attempt so the retry policy can continue.
                    result = 'open-failed';
                }
            }
            return result === 'open-failed' ? { [CAPTURE_FAILURE]: true } : result;
        },
    };
    const text = {
        read: async (frame: unknown): Promise<string | undefined> => {
            if (frame && typeof frame === 'object' && (frame as Record<string, unknown>)[CAPTURE_FAILURE] === true) {
                return undefined;
            }
            const frames = Array.isArray(frame) ? frame : [frame];
            const titles: string[] = [];
            for (const value of frames) {
                if (!value || typeof value !== 'object') continue;
                const candidate = value as Partial<Parameters<OverlayOcrRunner['recognize']>[0]>;
                // A decoder can briefly report a narrow/invalid crop while a
                // live stream is joining. Never hand those dimensions to
                // Tesseract; it emits noisy "too small to scale" warnings.
                if (
                    typeof candidate.width !== 'number' ||
                    typeof candidate.height !== 'number' ||
                    candidate.width < 3 ||
                    candidate.height < 3
                ) {
                    continue;
                }
                const words = await ocr.recognize(candidate as Parameters<OverlayOcrRunner['recognize']>[0]);
                const title = words.map((word) => word.text.trim()).filter(Boolean).join(' ').trim();
                if (title) titles.push(title);
            }
            if (titles.length === 0) return undefined;
            const counts = new Map<string, { title: string; count: number }>();
            for (const title of titles) {
                const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                const entry = counts.get(key) ?? { title, count: 0 };
                entry.count += 1;
                counts.set(key, entry);
            }
            return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.title;
        },
    };
    const epg = new SyntheticEpgWriter((sourceUrl, programs) =>
        epgWorkerService.writeSyntheticPrograms(sourceUrl, programs)
    );
    return new OverlayTitleScanService(frames, text, epg);
}
