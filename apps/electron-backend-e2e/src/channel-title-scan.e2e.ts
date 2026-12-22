import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installEmbeddedMpvSessionCapture } from './embedded-mpv-frame-copy-packaged-fixtures';
import {
    buildM3uContent,
    openSettings,
    openSettingsSection,
    saveSettings,
    goToDashboard,
    workspaceRoot,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';

test('right-click scans just the selected channel without enrolling it', async ({
    dataDir,
}) => {
    const playlist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'Sample One',
                tvgId: 'sample-one',
                url: 'https://example.test/one.m3u8',
            },
            {
                name: 'Sample Two',
                tvgId: 'sample-two',
                url: 'https://example.test/two.m3u8',
            },
        ]),
        { contentType: 'application/x-mpegurl', resourcePath: '/playlist.m3u' }
    );
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await app.electronApp.evaluate(({ ipcMain }) => {
            const scope = globalThis as typeof globalThis & {
                scans: unknown[];
            };
            scope.scans = [];
            ipcMain.removeHandler('OVERLAY_TITLE_SCAN');
            ipcMain.handle('OVERLAY_TITLE_SCAN', (_event, request) => {
                scope.scans.push(request.channels);
                return { detected: 1 };
            });
        });
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await waitForM3uCatalog(page);
        const row = channelItemByTitle(page, 'Sample Two');
        await row.click({ button: 'right' });
        await page
            .getByRole('menuitem', { name: 'Scan this channel now' })
            .click();
        await expect(
            page.getByText('EPG updated for Sample Two.')
        ).toBeVisible();
        const scans = await app.electronApp.evaluate(
            () => (globalThis as typeof globalThis & { scans: unknown[] }).scans
        );
        expect(scans).toEqual([
            [
                expect.objectContaining({
                    channelKey: 'sample-two',
                    streamUrl: 'https://example.test/two.m3u8',
                }),
            ],
        ]);
        await row.click({ button: 'right' });
        await expect(
            page.getByRole('menuitem', { name: 'Add to screen capture' })
        ).toBeVisible();
    } finally {
        await closeElectronApp(app);
        await playlist.close();
    }
});

test('a context scan closes embedded playback then reopens the original live channel', async ({
    dataDir,
}) => {
    const media = readFileSync(
        join(
            workspaceRoot,
            'apps/electron-backend-e2e/src/fixtures/live-subtitles.mkv'
        )
    );
    const server = createServer((_req, res) =>
        res
            .writeHead(200, {
                'Content-Type': 'video/x-matroska',
                'Content-Length': media.length,
            })
            .end(media)
    );
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const addr = server.address();
    if (!addr || typeof addr === 'string')
        throw new Error('Fixture unavailable');
    const url = 'http://127.0.0.1:' + addr.port + '/sample.ts';
    const playlist = await createMutableTextServer(
        buildM3uContent([
            { name: 'Playing fixture', tvgId: 'playing', url },
            {
                name: 'Scan fixture',
                tvgId: 'scan',
                url: 'https://example.test/scan.ts',
            },
        ]),
        { contentType: 'application/x-mpegurl', resourcePath: '/playlist.m3u' }
    );
    const app = await launchElectronApp(dataDir, {
        env: {
            IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
            IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1',
            IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
        },
    });
    try {
        const page = app.mainWindow;
        test.skip(
            !(
                await page.evaluate(() =>
                    window.electron.getEmbeddedMpvSupport()
                )
            ).supported,
            'Requires embedded MPV'
        );
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await saveSettings(page);
        await goToDashboard(page);
        await installEmbeddedMpvSessionCapture(app);
        await app.electronApp.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('OVERLAY_TITLE_SCAN');
            ipcMain.handle(
                'OVERLAY_TITLE_SCAN',
                (_event, request) =>
                    new Promise((resolve) => {
                        if (
                            !request.interruptedSessionId ||
                            request.channels[0].channelKey !== 'scan'
                        )
                            return resolve({ busy: true });
                        (
                            globalThis as typeof globalThis & {
                                finishScan: () => void;
                            }
                        ).finishScan = () => resolve({ detected: 0 });
                    })
            );
        });
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await waitForM3uCatalog(page);
        await channelItemByTitle(page, 'Playing fixture').click();
        const sessions = () =>
            page.evaluate(
                (url) =>
                    window.__packagedEmbeddedMpvSessions
                        ?.filter(
                            (s) => s.streamUrl === url && s.status === 'playing'
                        )
                        .map((s) => s.id) ?? [],
                url
            );
        await expect
            .poll(async () => (await sessions()).length)
            .toBeGreaterThan(0);
        const first = (await sessions()).at(-1);
        await channelItemByTitle(page, 'Scan fixture').click({
            button: 'right',
        });
        await page
            .getByRole('menuitem', { name: 'Scan this channel now' })
            .click();
        await expect(page.getByTestId('embedded-mpv-stopped')).toBeVisible();
        await expect
            .poll(() =>
                page.evaluate(
                    (id) =>
                        window.__packagedEmbeddedMpvSessions?.some(
                            (s) => s.id === id && s.status === 'closed'
                        ),
                    first
                )
            )
            .toBe(true);
        await app.electronApp.evaluate(() =>
            (
                globalThis as typeof globalThis & { finishScan: () => void }
            ).finishScan()
        );
        await expect
            .poll(async () => (await sessions()).some((id) => id !== first))
            .toBe(true);
    } finally {
        await closeElectronApp(app);
        await playlist.close();
        server.close();
    }
});
