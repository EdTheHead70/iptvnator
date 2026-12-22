import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { combineOverlayTitles, OverlayOcrRunner } from './overlay-ocr-runner';
import { OverlayTitleScanService } from './overlay-title-scan.service';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import { captureFrames } from './overlay-capture-window';
import { epgWorkerService } from '../events/epg-worker.service';

/** Builds the production scanner while keeping capture/OCR testable. */
export async function createOverlayTitleScanService(): Promise<OverlayTitleScanService> {
    const ocr = new OverlayOcrRunner(50);
    const frames = {
        read: async (channel: OverlayTitleScanChannel, signal: AbortSignal, profile?: unknown): Promise<unknown> => {
            if (signal.aborted) return;
            const result = await captureFrames(channel, profile);
            return result === 'open-failed' ? { captureFailure: true } : result;
        },
    };
    const text = {
        read: async (frame: unknown): Promise<string | undefined> => {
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
                titles.push(title);
            }
            return combineOverlayTitles(titles);
        },
    };
    const epg = new SyntheticEpgWriter((sourceUrl, programs, signal) =>
        epgWorkerService.writeSyntheticPrograms(sourceUrl, programs, signal)
    );
    return new OverlayTitleScanService(frames, text, epg);
}
