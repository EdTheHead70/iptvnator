/** One OCR word with the geometry tesseract reports for it. */
export interface OcrWord {
    readonly text: string;
    readonly confidence: number;
    /** Bounding box, in pixels of the (already scaled) image. */
    readonly y0: number;
    readonly y1: number;
}

const TITLE_WORD_PATTERN = /^[A-Za-z0-9'’.-]+$/u;

/**
 * True when a token looks like part of a title: letters/digits with only
 * title-typical punctuation. Drops OCR debris such as unmatched brackets.
 */
export function isTitleWord(text: string): boolean {
    return TITLE_WORD_PATTERN.test(text) && /[A-Za-z0-9]/.test(text);
}

/**
 * Keeps only words that can belong to the overlay title: title-like tokens
 * that are tall enough and confidently read. An uncertain title-sized word
 * rejects the candidate rather than silently shortening it. The broadcast year tag is set
 * in a subscript-size font, so it fails both checks; real title words that
 * contain digits (2012, 40-YEAR-OLD) survive.
 */
export function selectTitleWords(
    words: readonly OcrWord[],
    options: { minHeightRatio: number; minConfidence: number }
): string[] {
    if (words.length === 0) {
        return [];
    }
    const tallest = Math.max(...words.map((w) => w.y1 - w.y0));
    const candidates = words.filter(
        (w) =>
            w.y1 - w.y0 >= options.minHeightRatio * tallest &&
            isTitleWord(w.text)
    );
    // Dropping one uncertain title word changes the title itself. Let the
    // scanner retry the whole read instead of confirming the remaining words.
    if (
        candidates.some(
            (w) =>
                !Number.isFinite(w.confidence) ||
                w.confidence < options.minConfidence
        )
    ) {
        return [];
    }
    return candidates.map((w) => w.text);
}

/** Normalizes raw OCR text into title-like tokens (text-only fallback path). */
export function cleanTitleText(text: string): string {
    return text.split(/\s+/).filter(isTitleWord).join(' ').trim();
}
