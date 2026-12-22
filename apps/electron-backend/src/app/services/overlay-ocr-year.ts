import { readOverlayPng } from './overlay-ocr-read';
import { PNG } from 'pngjs';
import type { Page, PSM, Worker, Word } from 'tesseract.js';

export function wordsOf(page: Page): Word[] {
    return (page.blocks ?? []).flatMap(block =>
        block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words))
    );
}

export function plausibleYear(text: string): boolean {
    return /^(19|20)\d{2}$/.test(text) && Number(text) <= new Date().getFullYear() + 1;
}

/** Ties stay inconclusive so variant order cannot decide a guide entry. */
export function vote(values: string[], minimum: number): string | undefined {
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    const [best, next] = [...counts].sort((a, b) => b[1] - a[1]);
    if (best && best[1] >= minimum && best[1] !== next?.[1]) return best[0];
}

interface DigitRead {
    text: string;
    confidence: number;
}

export function verifiedYear<T extends DigitRead>(bracketed: string[], digits: T[]): T | undefined {
    const hint = vote(bracketed.filter(plausibleYear), 2);
    const valid = digits.filter(read => plausibleYear(read.text) && read.confidence >= 60);
    const year = vote(valid.map(read => read.text), hint ? 1 : 2);
    if (!year || (hint && hint !== year)) return;
    return valid.filter(read => read.text === year).sort((a, b) => b.confidence - a.confidence)[0];
}

function crop(source: PNG, x: number, y: number, width: number, height: number) {
    const region = new PNG({ width, height });
    PNG.bitblt(source, region, x, y, width, height, 0, 0);
    return PNG.sync.write(region);
}

/** Locate the small label independently of the title and read inside its brackets. */
export async function readOverlayYear(worker: Worker, grayscale: Buffer, variants: Word[][], fast = true) {
    const source = PNG.sync.read(grayscale);
    if (source.width < 20 || source.height < 6) return;
    const regions = new Map<string, Word['bbox']>();
    const scanned = new Set<string>();
    const hints: string[] = [];
    function addRegion(box: Word['bbox']) {
        const { x0, x1, y0, y1 } = box;
        if (x1 - x0 >= 20 && y1 - y0 >= 6 && x0 >= 0 && x1 <= source.width &&
            y0 >= 0 && y1 <= source.height) {
            const key = [x0, x1, y0, y1].join(',');
            if (!scanned.has(key)) regions.set(key, box);
        }
    }
    for (const words of variants) {
        const match = words.find(word => /^(?:\((?:19|20)\d{2}\)|\[(?:19|20)\d{2}\])$/.test(word.text.trim()));
        if (match) {
            hints.push(match.text.trim().slice(1, -1));
            addRegion(match.bbox);
        }
    }

    const reads: Array<DigitRead & { y0: number; y1: number }> = [];
    async function readRegions() {
        await worker.setParameters({ tessedit_pageseg_mode: '7' as PSM });
        for (const { x0, y0, x1, y1 } of regions.values()) {
            const padding = Math.round((y1 - y0) / 9);
            const top = Math.max(0, y0 - padding);
            const bottom = Math.min(source.height, y1 + padding);
            const span = x1 - x0;
            for (const inset of new Set([Math.round(span * 0.08), Math.round(span * 0.1)])) {
                if ((span - 2 * inset) * 36 < (bottom - top) * 3) continue;
                const data = await readOverlayPng(worker, crop(source, x0 + inset, top, span - 2 * inset, bottom - top));
                reads.push({ text: data.text.trim(), confidence: data.confidence, y0, y1 });
            }
        }
        for (const key of regions.keys()) scanned.add(key);
        regions.clear();
    }

    try {
        await worker.setParameters({ tessedit_char_whitelist: '0123456789' });
        if (fast && regions.size) {
            await readRegions();
            const confident = reads.filter(read => plausibleYear(read.text) && read.confidence >= 60);
            const result = verifiedYear(hints, confident);
            if (result && confident.length >= 2 && confident.every(read => read.confidence >= 85 && read.text === result.text)) {
                return result;
            }
        }

        // Search overlapping windows even when the title passes agree on a year.
        const width = Math.min(source.width, Math.max(90, Math.round(source.width * 0.3)));
        const height = Math.min(source.height, Math.max(36, Math.round(source.height * 0.58)));
        const last = source.width - width;
        const step = Math.max(12, Math.round(source.width * 0.05));
        await worker.setParameters({ tessedit_pageseg_mode: '11' as PSM });
        for (let offset = 0; offset < last + step; offset += step) {
            const x = Math.min(last, offset);
            const data = await readOverlayPng(worker, crop(source, x, 0, width, height), true);
            const matches = wordsOf(data).filter(word => /^(19|20)\d{2}$/.test(word.text.trim()));
            if (matches.length !== 1) continue;
            const { text, confidence, bbox } = matches[0];
            reads.push({ text: text.trim(), confidence, y0: bbox.y0, y1: bbox.y1 });
            if (bbox.x0 > 0 && bbox.x1 < width) {
                addRegion({ ...bbox, x0: x + bbox.x0, x1: x + bbox.x1 });
            }
        }

        if (regions.size) await readRegions();
        return verifiedYear(hints, reads);
    } finally {
        await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' as PSM });
    }
}
