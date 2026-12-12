import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

test('real OCR completes an empty title read using the default development language-data path', async ({
    dataDir,
}) => {
    test.skip(
        !existsSync(
            join(
                workspaceRoot,
                'dist/apps/electron-backend/tessdata/eng.traineddata'
            )
        ),
        'Requires the locally built OCR language asset; UI and initialization failure tests remain hermetic.'
    );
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
        const result = await app.mainWindow.evaluate(
            async (streamUrl) =>
                window.electron.testReadOverlayTitle({
                    channel: {
                        channelKey: 'synthetic-ocr',
                        displayName: 'Example OCR',
                        streamUrl,
                    },
                    profile: {
                        id: 'synthetic-ocr',
                        crop: { xFrac: 0, yFrac: 0, wFrac: 1, hFrac: 1 },
                        scale: 1,
                        binarize: { window: 31, delta: 12 },
                        filters: { minHeightRatio: 0.5, minConfidence: 60 },
                        stability: { grabs: 1, grabDelayMs: 0, minAgree: 1 },
                    },
                }),
            `http://127.0.0.1:${address.port}/white.m3u8`
        );
        expect(result.title).toBeNull();
        expect(result.image).toMatch(/^data:image\/png;base64,/);
    } finally {
        await closeElectronApp(app);
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
