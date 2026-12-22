import type { Worker } from 'tesseract.js';
import { redactSensitiveData } from '@iptvnator/shared/logging';

// Tesseract scales segmented lines to 36px high. Even a large input can
// contain a narrow speck that produces these diagnostics inside the engine.
// Capture per read so other workers and Electron stderr remain untouched.
export async function readOverlayPng(
    worker: Worker,
    png: Buffer,
    blocks = false
) {
    const { data } = await worker.recognize(
        png,
        {},
        { blocks, text: true, debug: true }
    );
    const diagnostics = data.debug
        ?.replace(
            /Image too small to scale!! \(\d+x36 vs min width of 3\)\s*(?:Line cannot be recognized!!)?/g,
            ''
        )
        .trim();
    if (diagnostics)
        console.warn('[title-capture] OCR:', redactSensitiveData(diagnostics));
    return data;
}
