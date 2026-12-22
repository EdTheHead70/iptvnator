import { readOverlayPng } from './overlay-ocr-read';
import { PNG } from 'pngjs';
import type { PSM, Worker } from 'tesseract.js';
import type { OcrWord } from './overlay-ocr-runner';

interface Run {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** Separate bright glyphs by blank columns. Bounds are exclusive on the right and bottom. */
function findInitials(image: PNG, threshold: number) {
    const runs: Run[] = [];
    for (let x = 0; x < image.width; x++) {
        let top = image.height;
        let bottom = 0;
        for (let y = 0; y < image.height; y++) {
            if (image.data[4 * (y * image.width + x)] < threshold) continue;
            top = Math.min(top, y);
            bottom = y + 1;
        }
        if (!bottom) continue;
        const last = runs[runs.length - 1];
        if (last?.right === x) {
            last.right++;
            last.top = Math.min(last.top, top);
            last.bottom = Math.max(last.bottom, bottom);
        } else {
            runs.push({ left: x, right: x + 1, top, bottom });
        }
    }

    for (let i = 0; i + 4 < runs.length; i++) {
        const first = runs[i];
        const height = first.bottom - first.top;
        if (height < 8 || first.right - first.left > height * 1.5) continue;
        const letters = [first];
        for (let j = i + 1; j + 1 < runs.length; j += 2) {
            const dot = runs[j];
            const next = runs[j + 1];
            if (
                dot.left - runs[j - 1].right > height / 2 ||
                next.left - dot.right > height / 2 ||
                dot.right - dot.left > height * 0.45 ||
                dot.bottom - dot.top > height * 0.42 ||
                Math.abs(dot.bottom - first.bottom) > height * 0.2 ||
                Math.abs(next.top - first.top) > height * 0.2 ||
                Math.abs(next.bottom - first.bottom) > height * 0.2 ||
                next.right - next.left > height * 1.5
            )
                break;
            letters.push(next);
        }
        if (letters.length >= 3) return letters;
    }
}

/** Mask out only the separators and normalize letter height for single-word OCR. */
function initialCrop(image: PNG, letters: Run[], threshold: number) {
    const top = Math.min(...letters.map((letter) => letter.top));
    const bottom = Math.max(...letters.map((letter) => letter.bottom));
    const left = letters[0].left;
    const right = letters[letters.length - 1].right;
    const scale = 60 / (bottom - top);
    const width = Math.round((right - left) * scale);
    const png = new PNG({ width: width + 30, height: 90 });
    png.data.fill(255);
    for (let x = 0; x < width; x++) {
        const col = left + Math.floor(x / scale);
        if (!letters.some((letter) => col >= letter.left && col < letter.right))
            continue;
        for (let y = 0; y < 60; y++) {
            const row = top + Math.floor(y / scale);
            if (image.data[4 * (row * image.width + col)] < threshold) continue;
            const offset = 4 * ((y + 15) * png.width + x + 15);
            png.data.fill(0, offset, offset + 3);
        }
    }
    return { png: PNG.sync.write(png), top, bottom };
}

export async function readDottedInitials(
    worker: Worker,
    grayscale: Buffer,
    minConfidence: number
): Promise<OcrWord | undefined> {
    const image = PNG.sync.read(grayscale);
    let peak = 0;
    for (let i = 0; i < image.data.length; i += 4)
        peak = Math.max(peak, image.data[i]);
    if (peak < 40) return;
    const threshold = Math.round(peak * 0.71);
    const letters = findInitials(image, threshold);
    if (!letters) return;
    try {
        await worker.setParameters({
            tessedit_pageseg_mode: '8' as PSM,
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        });
        let result: OcrWord | undefined;
        for (const level of [threshold, Math.round(peak * 0.74)]) {
            const { png, top, bottom } = initialCrop(image, letters, level);
            const data = await readOverlayPng(worker, png);
            const text = data.text.trim();
            if (
                !/^[A-Z]+$/.test(text) ||
                text.length !== letters.length ||
                !(data.confidence >= Math.max(70, minConfidence))
            )
                return;
            const dotted = text.split('').join('.');
            if (result && result.text !== dotted) return;
            result = {
                text: dotted,
                confidence: Math.min(
                    result?.confidence ?? 100,
                    data.confidence
                ),
                y0: top,
                y1: bottom,
            };
        }
        return result;
    } finally {
        await worker.setParameters({
            tessedit_char_whitelist: '',
            tessedit_pageseg_mode: '6' as PSM,
        });
    }
}
