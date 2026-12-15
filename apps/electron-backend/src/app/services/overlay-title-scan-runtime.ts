import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import { OverlayTitleScanService } from './overlay-title-scan.service';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import { openCaptureWindow, requestFrames } from './overlay-capture-window';
import { epgWorkerService } from '../events/epg-worker.service';

/** Builds the production scanner while keeping capture/OCR testable. */
export async function createOverlayTitleScanService(): Promise<OverlayTitleScanService> {
    let capture = await openCaptureWindow();
    const ocr = new OverlayOcrRunner(50);
    const frames = {
        read: async (channel: OverlayTitleScanChannel, _signal: AbortSignal, profile?: unknown): Promise<unknown> => {
            let result = await requestFrames(capture.webContents, channel, profile);
            if (result === 'open-failed') {
                if (!capture.isDestroyed()) capture.destroy();
                capture = await openCaptureWindow();
                result = await requestFrames(capture.webContents, channel, profile);
            }
            return result === 'open-failed' ? undefined : result[0];
        },
    };
    const text = {
        read: async (frame: unknown): Promise<string | undefined> => {
            if (!frame || typeof frame !== 'object') return undefined;
            const words = await ocr.recognize(frame as Parameters<OverlayOcrRunner['recognize']>[0]);
            const title = words.map((word) => word.text.trim()).filter(Boolean).join(' ').trim();
            return title || undefined;
        },
    };
    const epg = new SyntheticEpgWriter((sourceUrl, programs) =>
        epgWorkerService.writeSyntheticPrograms(sourceUrl, programs)
    );
    return new OverlayTitleScanService(frames, text, epg);
}
