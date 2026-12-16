import path from 'node:path';
import { existsSync } from 'node:fs';
import { app } from 'electron';
import { PNG } from 'pngjs';
import type { PSM } from 'tesseract.js';

export interface GrayFrame {
    readonly data: Uint8Array | Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
}

export interface OcrWord {
    readonly text: string;
    readonly confidence: number;
    readonly y0: number;
    readonly y1: number;
}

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
    /** Set when the current worker init failed; the next call retries. */
    private initFailure: unknown | undefined;

    constructor(
        private readonly minConfidence: number,
        private readonly idleTearDownMs = 60_000,
    ) {}

    /** OCR one grayscale band; returns only confident title words. */
    async recognize(frame: GrayFrame): Promise<OcrWord[]> {
        if (frame.width < 3 || frame.height < 3) return [];
        // Tesseract can split a mostly blank crop into one- or two-pixel line
        // images and then print "Image too small to scale" for each fragment.
        // Require visible horizontal signal before starting the worker. This
        // is deliberately conservative: a real title contains several
        // columns with measurable luminance variation.
        if (!hasReadableHorizontalSignal(frame)) return [];
        const worker = await this.acquire();
        this.lastUsedAt = Date.now();
        const options = {
            blocks: true,
        } as const;
        const readWords = (data: { blocks?: Array<{ paragraphs?: Array<{ lines?: Array<{ words?: Array<{ text: string; confidence: number; bbox: { y0: number; y1: number } }> }> }> }> }) => (data.blocks ?? []).flatMap((b) =>
            (b.paragraphs ?? [])
                .flatMap((p) => p.lines ?? [])
                .flatMap((l) => l.words ?? []),
        );
        await worker.setParameters({
            // The configured title region is a single burned-in line. Raw
            // line mode avoids Tesseract's layout pass, which can split a
            // sparse overlay into 1–2 pixel fragments and emit noisy scaling
            // warnings for each fragment.
            tessedit_pageseg_mode: '13' as PSM,
            preserve_interword_spaces: '1',
        });
        const first = await worker.recognize(toPng(frame), {}, options);
        const filterWords = (words: ReturnType<typeof readWords>) => words.filter((w) => {
            const text = w.text.trim();
            // Years are often rendered smaller and with lower contrast than
            // the title. Keep a plausible four-digit year even when it falls
            // below the normal word-confidence threshold.
            const isYear = /[([{]?\b(?:19|20)\d{2}\b[)\]}]?/.test(text);
            const hasText = /[A-Za-z0-9]/.test(text);
            return hasText && (w.confidence >= this.minConfidence || isYear);
        });
        const thresholdWords = filterWords(readWords(first.data));
        // Compare the thresholded and original grayscale crops. A hard local
        // threshold can turn a small translucent title into punctuation even
        // when the grayscale crop still contains recognizable letter shapes.
        const fallback = await worker.recognize(toGrayscalePng(frame), {}, options);
        const grayscaleWords = filterWords(readWords(fallback.data));
        const inverted = await worker.recognize(toInvertedPng(frame), {}, options);
        const invertedWords = filterWords(readWords(inverted.data));
        const green = await worker.recognize(toGreenPng(frame), {}, options);
        const greenWords = filterWords(readWords(green.data));
        // Stretch the local luminance range for pale or translucent title
        // overlays. This preserves glyph edges that adaptive thresholding can
        // erase when the background is brighter than the title plate.
        const contrast = await worker.recognize(toContrastPng(frame), {}, options);
        const contrastWords = filterWords(readWords(contrast.data));
        const contrastInverted = await worker.recognize(toContrastPng(frame, true), {}, options);
        const contrastInvertedWords = filterWords(readWords(contrastInverted.data));
        let blockWords: ReturnType<typeof filterWords> = [];
        if (thresholdWords.length === 0 && grayscaleWords.length === 0 && invertedWords.length === 0 && greenWords.length === 0 && contrastWords.length === 0 && contrastInvertedWords.length === 0) {
            // Multiline overlays are uncommon; retain support as a final
            // fallback without running the noisy layout pass on every crop.
            await worker.setParameters({ tessedit_pageseg_mode: '6' as PSM });
            const block = await worker.recognize(toGrayscalePng(frame), {}, options);
            blockWords = filterWords(readWords(block.data));
        }
        const score = (words: ReturnType<typeof filterWords>) => words.reduce((total, word) =>
            total + word.confidence + (word.text.match(/[A-Za-z0-9]/g)?.length ?? 0) * 20, 0);
        const candidates = [thresholdWords, grayscaleWords, invertedWords, greenWords, contrastWords, contrastInvertedWords, blockWords];
        const words = candidates.reduce((best, candidate) => score(candidate) > score(best) ? candidate : best, [] as ReturnType<typeof filterWords>);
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
            if (this.initFailure !== undefined) {
                const failure = this.initFailure;
                this.initFailure = undefined;
                throw failure instanceof Error
                    ? failure
                    : new Error(String(failure));
            }
            this.worker = await this.createTrackedWorker();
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
    /**
     * Creates the OCR worker, tracking initialization. Tesseract 7 can
     * report language-data failures through the error handler without ever
     * settling its own promise: the handler rejects a pending init here, so
     * a missing or corrupt asset fails the scan instead of hanging it.
     */
    private async createTrackedWorker() {
        try {
            let rejectInit!: (error: unknown) => void;
            const failed = new Promise<never>((_resolve, reject) => {
                rejectInit = reject;
            });
            const initializing = createOcrWorker((error) => {
                console.warn(
                    'On-screen title OCR worker error:',
                    error instanceof Error ? error.message : error,
                );
                this.initFailure = error;
                rejectInit(new Error('OCR initialization failed'));
                void this.dispose();
            });
            // Some Tesseract failures leave createWorker pending forever.
            // Reject our caller even when Tesseract does not reject its promise.
            const worker = await Promise.race([initializing, failed]);
            this.initFailure = undefined;
            return worker;
        } catch (error) {
            this.initFailure = error;
            this.worker = undefined;
            throw error;
        }
    }
}

function hasReadableHorizontalSignal(frame: GrayFrame): boolean {
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    let activeColumns = 0;
    for (let x = 0; x < frame.width; x++) {
        let min = 255;
        let max = 0;
        for (let y = 0; y < frame.height; y++) {
            const index = y * frame.width + x;
            const value = luminance(frame.data, index, rgba);
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
        if (max - min >= 10) activeColumns++;
        if (activeColumns >= 3) return true;
    }
    return false;
}

function trainedDataDir(): string {
    const override = process.env.IPTVNATOR_TESSDATA_DIR?.trim();
    if (override) return override;
    if ((process.versions as { electron?: string } | undefined)?.electron && app.isPackaged) {
        // extraResources maps the built tessdata directory to
        // <resources>/tessdata (see electron-builder.json).
        return path.join(process.resourcesPath, 'tessdata');
    }
    // Electron launched from the compiled entry already has the backend
    // output directory as appPath; prefixing dist again hides the OCR asset.
    const adjacent = path.join(app.getAppPath(), 'tessdata');
    if (existsSync(path.join(adjacent, 'eng.traineddata'))) return adjacent;
    return path.join(app.getAppPath(), 'dist/apps/electron-backend/tessdata');
}

async function createOcrWorker(onError: (error: unknown) => void) {
    const { createWorker } = await import('tesseract.js');
    const localPath = trainedDataDir();
    const hasLocalData = existsSync(path.join(localPath, 'eng.traineddata'));
    // Packaged builds use the bundled plain traineddata. Development checkouts
    // without the asset fall back to Tesseract's standard language-data host.
    return createWorker('eng', 1, hasLocalData ? {
        langPath: localPath,
        gzip: false,
        cacheMethod: 'none',
        errorHandler: onError,
    } : { errorHandler: onError });
}

/** Encodes a grayscale band as PNG (for OCR and configurator previews). */
export function grayFrameToPng(frame: GrayFrame): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    const gray = new Uint8Array(frame.width * frame.height);
    for (let i = 0; i < gray.length; i++) gray[i] = luminance(frame.data, i, rgba);
    for (let i = 0; i < frame.width * frame.height; i++) {
        const x = i % frame.width;
        const y = Math.floor(i / frame.width);
        let sum = 0;
        let count = 0;
        for (let yy = Math.max(0, y - 3); yy <= Math.min(frame.height - 1, y + 3); yy++) {
            for (let xx = Math.max(0, x - 3); xx <= Math.min(frame.width - 1, x + 3); xx++) {
                sum += gray[yy * frame.width + xx];
                count++;
            }
        }
        const v = gray[i] >= sum / count + 8 ? 255 : 0;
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

function toGrayscalePng(frame: GrayFrame): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    for (let i = 0; i < frame.width * frame.height; i++) {
        const value = luminance(frame.data, i, rgba);
        png.data[i * 4] = value;
        png.data[i * 4 + 1] = value;
        png.data[i * 4 + 2] = value;
        png.data[i * 4 + 3] = 255;
    }
    return PNG.sync.write(png);
}

function toInvertedPng(frame: GrayFrame): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    for (let i = 0; i < frame.width * frame.height; i++) {
        const value = 255 - luminance(frame.data, i, rgba);
        png.data[i * 4] = value;
        png.data[i * 4 + 1] = value;
        png.data[i * 4 + 2] = value;
        png.data[i * 4 + 3] = 255;
    }
    return PNG.sync.write(png);
}

function toGreenPng(frame: GrayFrame): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    for (let i = 0; i < frame.width * frame.height; i++) {
        const value = rgba ? frame.data[i * 4 + 1] : frame.data[i];
        png.data[i * 4] = value;
        png.data[i * 4 + 1] = value;
        png.data[i * 4 + 2] = value;
        png.data[i * 4 + 3] = 255;
    }
    return PNG.sync.write(png);
}

function toContrastPng(frame: GrayFrame, invert = false): Buffer {
    const png = new PNG({ width: frame.width, height: frame.height });
    const rgba = frame.data.length >= frame.width * frame.height * 4;
    const values = new Uint8Array(frame.width * frame.height);
    let min = 255;
    let max = 0;
    for (let i = 0; i < values.length; i++) {
        const value = luminance(frame.data, i, rgba);
        values[i] = value;
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    const range = Math.max(1, max - min);
    for (let i = 0; i < values.length; i++) {
        const stretched = Math.round(((values[i] - min) * 255) / range);
        const value = invert ? 255 - stretched : stretched;
        png.data[i * 4] = value;
        png.data[i * 4 + 1] = value;
        png.data[i * 4 + 2] = value;
        png.data[i * 4 + 3] = 255;
    }
    return PNG.sync.write(png);
}

function luminance(data: Uint8Array | Uint8ClampedArray, index: number, rgba: boolean): number {
    if (!rgba) return data[index];
    const offset = index * 4;
    return Math.round(data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114);
}
