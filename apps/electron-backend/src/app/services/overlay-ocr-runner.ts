import path from 'node:path';
import { app } from 'electron';
import type { GrayFrame, OcrWord } from '@iptvnator/playback/overlay-title';
import { PNG } from 'pngjs';

/**
 * Runs tesseract.js OCR in the main process over captured frame bands.
 *
 * The language data must be self-hosted: the packaged app has no reliable
 * network access for CDN downloads and the renderer CSP forbids them, so
 * `eng.traineddata` ships as a packaged resource (see packaging docs). An
 * environment override keeps development and E2E runs hermetic.
 */
export class OverlayOcrRunner {
    private worker: Awaited<ReturnType<typeof createOcrWorker>> | undefined;
    private lastUsedAt = 0;
    private idleTimer: NodeJS.Timeout | undefined;

    constructor(
        private readonly minConfidence: number,
        private readonly idleTearDownMs = 60_000,
    ) {}

    /** OCR one grayscale band; returns only confident title words. */
    async recognize(frame: GrayFrame): Promise<OcrWord[]> {
        const worker = await this.acquire();
        this.lastUsedAt = Date.now();
        const { data } = await worker.recognize(toPng(frame), {}, {
            blocks: true,
        });
        const words = (data.blocks ?? []).flatMap((b) =>
            (b.paragraphs ?? [])
                .flatMap((p) => p.lines ?? [])
                .flatMap((l) => l.words ?? []),
        );
        return words.map((w) => ({
            text: w.text,
            confidence: w.confidence,
            y0: w.bbox.y0,
            y1: w.bbox.y1,
        }));
    }

    /** Destroys the worker immediately (used on scan end and shutdown). */
    async dispose(): Promise<void> {
        clearTimeout(this.idleTimer);
        this.idleTimer = undefined;
        const worker = this.worker;
        this.worker = undefined;
        await worker?.terminate();
    }

    private async acquire() {
        if (!this.worker) {
            // A worker error (missing/corrupt traineddata is a supported
            // outcome of the optional asset build) must not escape as an
            // uncaught main-process exception: log it, drop the worker so
            // the next call starts fresh, and let this scan fail.
            this.worker = await createOcrWorker((error) => {
                console.warn(
                    'On-screen title OCR worker error:',
                    error instanceof Error ? error.message : error,
                );
                void this.dispose();
            });
        }
        // Tear down after quiet spells so idle memory drops back.
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(
            () => void this.dispose(),
            this.idleTearDownMs,
        );
        this.idleTimer.unref();
        return this.worker;
    }
}

function trainedDataDir(): string {
    const override = process.env.IPTVNATOR_TESSDATA_DIR?.trim();
    if (override) return override;
    return path.join(process.resourcesPath ?? app.getAppPath(), 'tessdata');
}

async function createOcrWorker(onError: (error: unknown) => void) {
    const { createWorker } = await import('tesseract.js');
    // gzip: false — the packaged asset is the plain eng.traineddata; the
    // default looks for eng.traineddata.gz and fails on a clean install.
    return createWorker('eng', 1, {
        langPath: trainedDataDir(),
        gzip: false,
        errorHandler: onError,
    });
}

/** Encodes a grayscale band as PNG (for OCR and configurator previews). */
export function grayFrameToPng(frame: GrayFrame): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    for (let i = 0; i < frame.width * frame.height; i++) {
        const v = frame.data[i];
        png.data[i * 4] = v;
        png.data[i * 4 + 1] = v;
        png.data[i * 4 + 2] = v;
        png.data[i * 4 + 3] = 255;
    }
    return PNG.sync.write(png);
}

function toPng(frame: GrayFrame): Buffer {
    return grayFrameToPng(frame);
}
