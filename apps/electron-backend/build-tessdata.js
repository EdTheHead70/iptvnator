#!/usr/bin/env node
/**
 * Copies the Tesseract traineddata file into the packaged resources.
 *
 * The binary is never committed: CI (or a local build) provides it via
 * IPTVNATOR_TESSDATA_SRC (a file or a directory holding eng.traineddata).
 * A missing source logs a warning and skips the copy so builds without the
 * OCR asset still succeed; the scan feature then reports unavailable
 * traineddata at runtime instead of failing the packaging step.
 */
const { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } = require('fs');
const { join, resolve } = require('path');

const OUT_DIR = resolve('dist/apps/electron-backend/tessdata');
const CANDIDATE_ROOTS = [
    process.env.IPTVNATOR_TESSDATA_SRC,
    resolve(__dirname, '..', '..', '.tessdata'),
].filter(Boolean);

function findTraineddata() {
    for (const root of CANDIDATE_ROOTS) {
        if (existsSync(root) && statSync(root).isFile()) return root;
        const direct = join(root, 'eng.traineddata');
        if (existsSync(direct)) return direct;
        if (existsSync(root)) {
            const hit = readdirSync(root).find((name) =>
                name.endsWith('.traineddata'),
            );
            if (hit) return join(root, hit);
        }
    }
    return null;
}

const source = findTraineddata();
if (!source) {
    if (process.env.IPTVNATOR_REQUIRE_TESSDATA === '1') {
        console.error(
            '[tessdata] eng.traineddata required but not found; set ' +
                'IPTVNATOR_TESSDATA_SRC. A release build cannot ship the ' +
                'on-screen title scan without it.',
        );
        process.exit(1);
    }
    console.warn(
        '[tessdata] eng.traineddata not found; set IPTVNATOR_TESSDATA_SRC. ' +
            'The packaged app will not be able to run on-screen title scans.',
    );
    process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
copyFileSync(source, join(OUT_DIR, 'eng.traineddata'));
console.log(`[tessdata] packaged ${source} -> ${OUT_DIR}`);
