import { readOverlayPng } from './overlay-ocr-read';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { app } from 'electron';
import { PNG } from 'pngjs';
import type { PSM, Word } from 'tesseract.js';
import { readDottedInitials } from './overlay-ocr-initials';
import { readOverlayYear, vote, wordsOf } from './overlay-ocr-year';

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
    private pending?: Promise<OcrWord[]>;
    private idleTimer: NodeJS.Timeout | undefined;
    /** Set when the current worker init failed; the next call retries. */
    private initFailure: unknown | undefined;

    constructor(
        private readonly minConfidence: number,
        private readonly idleTearDownMs = 60_000,
    ) {}

    // Test read and a scheduled scan can share a worker. Keep the digit
    // whitelist scoped to one frame, including when callers overlap.
    async recognize(frame: GrayFrame): Promise<OcrWord[]> {
        const previous = this.pending;
        const task = previous
            ? previous.catch(() => undefined).then(() => this.readFrame(frame))
            : this.readFrame(frame);
        this.pending = task;
        try {
            return await task;
        } finally {
            if (this.pending === task) {
                this.pending = undefined;
                if (this.worker) {
                    clearTimeout(this.idleTimer);
                    this.idleTimer = setTimeout(() => void this.dispose(), this.idleTearDownMs);
                    this.idleTimer.unref();
                }
            }
        }
    }

    private async readFrame(frame: GrayFrame): Promise<OcrWord[]> {
        if (frame.width < 3 || frame.height < 3 || frame.width * 36 < frame.height * 3 || !hasReadableHorizontalSignal(frame)) return [];
        const worker = await this.acquire();
        const grayscale = toGrayscalePng(frame);
        const variants: Word[][] = [];
        const read = async (png: Buffer) => {
            const data = await readOverlayPng(worker, png, true);
            variants.push(wordsOf(data));
        };
        await worker.setParameters({
            tessedit_pageseg_mode: '6' as PSM,
            preserve_interword_spaces: '1',
            user_defined_dpi: '300',
            tessedit_char_whitelist: '',
        });
        await read(grayscale);
        await read(toInvertedPng(frame));
        const fast = process.env.IPTVNATOR_OCR_FULL_SEARCH !== '1';
        let title = selectTitle(variants, this.minConfidence);
        // A pair of partial reads can agree after filtering out faint words.
        // Only skip the other passes when both complete reads are confident.
        if (!fast || !title || variants.some(words => words.some(word => word.confidence < 85))) {
            await read(toContrastPng(frame));
            await read(toContrastPng(frame, true));
            await read(grayFrameToPng(frame));
            await read(toGreenPng(frame));
            title = selectTitle(variants, this.minConfidence);
        }
        if (!title) {
            await worker.setParameters({ tessedit_pageseg_mode: '13' as PSM });
            await read(grayscale);
            await read(toInvertedPng(frame));
            title = selectTitle(variants, this.minConfidence);
        }
        // A short, noisy read can win even when the actual initials were
        // fused with a smaller date. Only replace it with a corroborated read.
        const initials = !title || title.map(word => word.text).join('').length <= 6
            ? await readDottedInitials(worker, grayscale, this.minConfidence)
            : undefined;
        if (!title && !initials) return [];
        const words = initials ? [initials] : (title ?? []).map(({ text, confidence, bbox }) => ({
            text: text.trim(), confidence, y0: bbox.y0, y1: bbox.y1,
        }));
        const year = await readOverlayYear(worker, grayscale, variants, fast);
        // A digits-only pass can rediscover a number in the title itself.
        if (year && !words.some(word => word.text === year.text)) {
            words.push({ text: '(' + year.text + ')', confidence: year.confidence, y0: year.y0, y1: year.y1 });
        }
        return words;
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
        // Start the idle clock only after all OCR passes finish.
        clearTimeout(this.idleTimer);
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

function titleKey(text: string): string {
    return text.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function selectTitle(variants: Word[][], minConfidence: number) {
    const candidates = variants.map(words => words.filter(word => {
        const token = word.text.trim();
        return word.confidence >= minConfidence && /[\p{L}\p{N}]/u.test(token)
            && !(/^[([{]?(?:19|20)\d{2}[)\]}]?$/.test(token) && /\D/.test(token))
            && !/^[([{]?\d{2,3}[)\]}]$/.test(token);
    }));
    const keys = candidates.map(words => titleKey(words.map(word => word.text).join(' ')));
    // Keep four-digit titles without accepting stray digits from a date crop.
    const winner = vote(keys.filter(key => /\p{L}/u.test(key) || /^\d{4}$/.test(key)), 2);
    return winner ? candidates[keys.indexOf(winner)] : undefined;
}

/** A missing or misread date must not split a vote for the same title. */
export function combineOverlayTitles(titles: string[]): string | undefined {
    const frames = titles.map(value => {
        const title = value.replace(/\s*\((?:19|20)\d{2}\)$/, '').trim();
        const year = value.match(/\(((?:19|20)\d{2})\)$/)?.[1];
        return { title, key: titleKey(title), year };
    });
    const winner = vote(frames.map(frame => frame.key).filter(Boolean), frames.length > 1 ? 2 : 1);
    if (!winner) return;
    const matching = frames.filter(frame => frame.key === winner);
    const year = vote(matching.flatMap(frame => frame.year ? [frame.year] : []), matching.length > 1 ? 2 : 1);
    return matching[0].title + (year ? ' (' + year + ')' : '');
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
