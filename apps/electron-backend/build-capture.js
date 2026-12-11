import esbuild from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Builds the hidden on-screen-title capture page the main process loads into
 * a show:false BrowserWindow: a minimal page that attaches hls.js to a muted
 * video element, grabs crop-band frames to a canvas, and ships raw RGBA to
 * the main process over IPC (OCR happens in main, not here).
 */
async function buildCapturePage() {
    const outDir = path.resolve('dist/apps/electron-backend/overlay-capture');
    mkdirSync(outDir, { recursive: true });

    await esbuild.build({
        entryPoints: [
            { in: 'apps/electron-backend/capture/overlay-capture.page.ts', out: 'page' },
            { in: 'apps/electron-backend/capture/overlay-capture.preload.ts', out: 'preload' },
        ],
        bundle: true,
        platform: 'browser',
        format: 'cjs',
        target: 'chrome140',
        minify: true,
        sourcemap: false,
        outdir: outDir,
        external: ['electron'],
        logLevel: 'warning',
    });

    copyFileSync(
        'apps/electron-backend/capture/overlay-capture.index.html',
        path.join(outDir, 'index.html'),
    );
    console.log('capture page built');
}

buildCapturePage().catch((error) => {
    console.error(error);
    process.exit(1);
});
