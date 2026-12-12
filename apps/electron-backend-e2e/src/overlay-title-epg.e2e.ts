import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

test('uncertain title words are retried before complete titles reach hourly EPG entries', async ({
    dataDir,
}) => {
    const server = createServer((request, response) => {
        const name = new URL(
            request.url ?? '/',
            'http://localhost'
        ).pathname.slice(1);
        if (!/^white(\.m3u8|-[0-2]\.ts)$/.test(name)) {
            response.writeHead(404).end();
            return;
        }
        response.setHeader(
            'Content-Type',
            name.endsWith('.m3u8')
                ? 'application/vnd.apple.mpegurl'
                : 'video/mp2t'
        );
        response.end(
            readFileSync(
                join(
                    __dirname,
                    'fixtures/title-capture',
                    name.endsWith('.ts') ? `${name}.bin` : name
                )
            )
        );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture address');
    const app = await launchElectronApp(dataDir);
    try {
        // Control only OCR words; capture, scanner, SQLite writes, mapping and guide IPC are real.
        await app.electronApp.evaluate(async (_electron, root) => {
            const { createRequire } = process.getBuiltinModule('module');
            const localRequire = createRequire(`${root}/package.json`);
            const tesseract = localRequire('tesseract.js');
            let reads = 0;
            tesseract.createWorker = async () => ({
                recognize: async () => {
                    const uncertain = ++reads <= 3;
                    const words = ['JOURNEY', 'THROUGH', 'THE', 'VALLEY'].map(
                        (text, index) => ({
                            text,
                            confidence:
                                uncertain && (index === 0 || index === 2)
                                    ? 45
                                    : 99,
                            bbox: { y0: 0, y1: 40 },
                        })
                    );
                    return {
                        data: {
                            blocks: [{ paragraphs: [{ lines: [{ words }] }] }],
                        },
                    };
                },
                terminate: async () => undefined,
            });
        }, workspaceRoot);
        await app.mainWindow.evaluate(() => {
            (window as unknown as { syntheticGuideChanges: number }).syntheticGuideChanges = 0;
            window.electron.onEpgDataChanged?.(() => {
                (window as unknown as { syntheticGuideChanges: number }).syntheticGuideChanges++;
            });
        });
        const result = await app.mainWindow.evaluate(async (streamUrl) => {
            const preview = await window.electron.testReadOverlayTitle({
                channel: { channelKey: 'example-hourly-cinema', displayName: 'Example Cinema', streamUrl },
                profile: {
                    id: 'synthetic-retry', crop: { xFrac: 0, yFrac: 0, wFrac: 1, hFrac: 1 },
                    scale: 1, binarize: { window: 31, delta: 12 },
                    filters: { minHeightRatio: 0.5, minConfidence: 60 },
                    stability: { grabs: 3, grabDelayMs: 0, minAgree: 2 },
                },
            });
            const beforeScan = await window.electron.getChannelPrograms('example-hourly-cinema');
            const scan = await window.electron.scanOverlayTitles({
                channels: [
                    {
                        channelKey: 'example-hourly-cinema',
                        displayName: 'Example Cinema',
                        streamUrl,
                    },
                ],
            });
            const programs = await window.electron.getChannelPrograms(
                'example-hourly-cinema'
            );
            const mapping = await window.electron.getEpgMapping(
                'example-hourly-cinema'
            );
            return { preview, beforeScan, scan, programs, mapping };
        }, `http://127.0.0.1:${address.port}/white.m3u8`);
        expect(result.preview.title).toBe('JOURNEY THROUGH THE VALLEY');
        expect(result.beforeScan).toHaveLength(0);
        expect(result.scan.started).toBe(true);
        expect(result.programs).toHaveLength(24);
        const ordered = [...result.programs].sort(
            (a, b) => Date.parse(a.start) - Date.parse(b.start)
        );
        for (let i = 0; i < ordered.length; i++) {
            expect(ordered[i].title).toBe('JOURNEY THROUGH THE VALLEY');
            expect(
                Date.parse(ordered[i].stop) - Date.parse(ordered[i].start)
            ).toBe(3600000);
            if (i > 0) expect(ordered[i].start).toBe(ordered[i - 1].stop);
        }
        await expect.poll(() => app.mainWindow.evaluate(() => (window as unknown as { syntheticGuideChanges: number }).syntheticGuideChanges)).toBeGreaterThan(0);
        for (const offset of [-60, 60]) {
            const current = await app.mainWindow.evaluate(async (offset) => {
                const nowMs = Date.now() - offset * 60000;
                const programs = await window.electron.getCurrentProgramsBatch(['example-hourly-cinema'], { sourceUrls: ['synthetic://on-screen-titles'], nowMs, displayOffsetMinutes: offset });
                const guide = await window.electron.getEpgProgramsForChannels({ channelIds: ['example-hourly-cinema'], fromMs: nowMs, toMs: nowMs + 1800000, displayOffsetMinutes: offset });
                return { programs, guide };
            }, offset);
            expect(current.programs['example-hourly-cinema']?.title).toBe('JOURNEY THROUGH THE VALLEY');
            expect(current.guide['example-hourly-cinema'].some((program) => program.start === ordered[0].start)).toBe(true);
        }
        await app.mainWindow.evaluate(() => window.electron.setEpgEnabled(false));
        const disabled = await app.mainWindow.evaluate(() => window.electron.scanOverlayTitles({ channels: [{ channelKey: 'example-disabled', displayName: 'Example Disabled', streamUrl: 'https://stream.example/disabled.m3u8' }] }));
        expect(disabled).toMatchObject({ started: false, reason: 'epg-disabled' });
        expect(result.mapping).toMatchObject({
            epgChannelId: 'example-hourly-cinema',
        });
    } finally {
        await closeElectronApp(app);
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
