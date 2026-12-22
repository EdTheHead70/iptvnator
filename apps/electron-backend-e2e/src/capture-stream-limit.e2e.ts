import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
} from './electron-test-fixtures';

test('title capture defaults to one connection and saves a higher allowance', async ({
    dataDir,
}) => {
    let app = await launchElectronApp(dataDir);
    try {
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'capture');
        const limit = app.mainWindow.getByLabel('Maximum simultaneous streams');
        await expect(limit).toHaveCount(0);
        await openSettingsSection(app.mainWindow, 'playback');
        await expect(limit).toHaveValue('1');
        await limit.fill('2');
        await saveSettings(app.mainWindow);
        await closeElectronApp(app);
        app = await launchElectronApp(dataDir);
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'playback');
        await expect(
            app.mainWindow.getByLabel('Maximum simultaneous streams')
        ).toHaveValue('2');
    } finally {
        await closeElectronApp(app);
    }
});

test('macOS embedded playback blocks another stream and supplies its own decoded frame', async ({
    dataDir,
}) => {
    test.skip(
        process.platform !== 'darwin',
        'Requires the macOS native-view addon'
    );
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1' },
    });
    try {
        const page = app.mainWindow;
        const streamUrl = resolve(
            workspaceRoot,
            'apps/web-e2e/src/fixtures/dash/clear-video.mp4'
        );
        const id = await page.evaluate(async (url) => {
            const player = await window.electron.createEmbeddedMpvSession(
                { x: 0, y: 0, width: 320, height: 180 },
                'Sample',
                0
            );
            await window.electron.loadEmbeddedMpvPlayback(player.id, {
                streamUrl: url,
                title: 'Sample',
                isLive: false,
            });
            return player.id;
        }, streamUrl);
        try {
            const other = await page.evaluate(() =>
                window.electron.scanOverlayTitles?.({
                    channels: [
                        {
                            channelKey: 'other',
                            displayName: 'Other',
                            streamUrl: 'https://example.test/other',
                        },
                    ],
                })
            );
            expect(other).toMatchObject({ limited: true });
            const probe = await page.evaluate(() =>
                window.electron.probeStreamUrl(
                    'https://example.test/other',
                    'HEAD',
                    undefined,
                    { maxStreams: 1 }
                )
            );
            expect(probe).toMatchObject({ status: 0, error: 'stream-limit' });
            await expect
                .poll(() =>
                    page.evaluate(async (url) => {
                        try {
                            const frames =
                                await window.electron.captureOverlayTitleFrame?.(
                                    {
                                        channel: {
                                            channelKey: 'sample',
                                            displayName: 'Sample',
                                            streamUrl: url,
                                        },
                                        profile: {},
                                        mode: 'full',
                                    }
                                );
                            return Array.isArray(frames)
                                ? [frames[0].width, frames[0].height]
                                : [];
                        } catch {
                            return [];
                        }
                    }, streamUrl)
                )
                .toEqual([320, 180]);
            const capacity = await page.evaluate(async () => {
                const bridge = window.electron;
                const batch = await bridge.beginChannelTest?.();
                if (!batch) throw new Error('Missing channel test session');
                const stops: string[] = [];
                const remove = bridge.onChannelTestStopPlayback?.((session) => {
                    stops.push(session);
                    void bridge.disposeEmbeddedMpvSession(session);
                });
                try {
                    const spare = await bridge.prepareChannelTest?.(batch, 2);
                    const before = stops.length;
                    const single = await bridge.prepareChannelTest?.(batch, 1);
                    return { spare, before, single, stops };
                } finally {
                    remove?.();
                    await bridge.endChannelTest?.(batch);
                }
            });
            expect(capacity).toEqual({ spare: 1, before: 0, single: 1, stops: [id] });
        } finally {
            await page.evaluate(
                (session) => window.electron.disposeEmbeddedMpvSession(session),
                id
            );
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('starting playback closes an in-flight scan connection before it retries', async ({
    dataDir,
}) => {
    test.skip(process.platform !== 'darwin', 'Uses macOS embedded MPV');
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1' },
    });
    let requests = 0;
    let closed = false;
    const server = createServer((_request, response) => {
        requests++;
        response.on('close', () => {
            closed = true;
        });
        response.writeHead(200, {
            'Content-Type': 'video/mp2t',
            'Access-Control-Allow-Origin': '*',
        });
        response.flushHeaders();
    });
    try {
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
        const address = server.address();
        if (!address || typeof address === 'string')
            throw new Error('Local fixture failed');
        const page = app.mainWindow;
        const scan = page.evaluate(
            (url) =>
                window.electron.scanOverlayTitles?.({
                    channels: [
                        {
                            channelKey: 'sample',
                            displayName: 'Sample',
                            streamUrl: url,
                        },
                    ],
                }),
            'http://127.0.0.1:' + address.port + '/sample.ts'
        );
        await expect.poll(() => requests).toBe(1);
        const id = await page.evaluate(
            async (url) => {
                const player = await window.electron.createEmbeddedMpvSession(
                    { x: 0, y: 0, width: 320, height: 180 },
                    'Sample',
                    0
                );
                await window.electron.loadEmbeddedMpvPlayback(player.id, {
                    streamUrl: url,
                    title: 'Sample',
                });
                return player.id;
            },
            resolve(
                workspaceRoot,
                'apps/web-e2e/src/fixtures/dash/clear-video.mp4'
            )
        );
        expect(await scan).toMatchObject({ limited: true, cancelled: true });
        await expect.poll(() => closed).toBe(true);
        expect(requests).toBe(1);
        await page.evaluate(
            (session) => window.electron.disposeEmbeddedMpvSession(session),
            id
        );
    } finally {
        server.closeAllConnections();
        server.close();
        await closeElectronApp(app);
    }
});

test('a channel test excludes title scans even between probes with spare slots', async ({ dataDir }) => {
    const app = await launchElectronApp(dataDir);
    try {
        const results = await app.mainWindow.evaluate(async () => {
            const bridge = window.electron;
            const id = await bridge.beginChannelTest?.();
            if (!id) throw new Error('Channel test failed to start');
            const scan = () => bridge.scanOverlayTitles?.({ channels: [], maxStreams: 4 });
            let blocked;
            try {
                blocked = await scan();
            } finally {
                await bridge.endChannelTest?.(id);
            }
            return [blocked, await scan()];
        });
        expect(results[0]).toMatchObject({ busy: true, testing: true });
        expect(results[1]).toMatchObject({ detected: 0, cancelled: false });
    } finally {
        await closeElectronApp(app);
    }
});
