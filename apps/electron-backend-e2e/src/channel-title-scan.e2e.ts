import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';

test('right-click scans just the selected channel without enrolling it', async ({ dataDir }) => {
    const playlist = await createMutableTextServer(
        buildM3uContent([
            { name: 'Sample One', tvgId: 'sample-one', url: 'https://example.test/one.m3u8' },
            { name: 'Sample Two', tvgId: 'sample-two', url: 'https://example.test/two.m3u8' },
        ]),
        { contentType: 'application/x-mpegurl', resourcePath: '/playlist.m3u' }
    );
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await app.electronApp.evaluate(({ ipcMain }) => {
            const scope = globalThis as typeof globalThis & { scans: unknown[] };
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
        await page.getByRole('menuitem', { name: 'Scan this channel now' }).click();
        await expect(page.getByText('EPG updated for Sample Two.')).toBeVisible();
        const scans = await app.electronApp.evaluate(
            () => (globalThis as typeof globalThis & { scans: unknown[] }).scans
        );
        expect(scans).toEqual([[expect.objectContaining({
            channelKey: 'sample-two', streamUrl: 'https://example.test/two.m3u8',
        })]]);
        await row.click({ button: 'right' });
        await expect(page.getByRole('menuitem', { name: 'Add to screen capture' })).toBeVisible();
    } finally {
        await closeElectronApp(app);
        await playlist.close();
    }
});
