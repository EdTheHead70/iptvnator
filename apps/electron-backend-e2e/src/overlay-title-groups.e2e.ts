import { fetchXtreamLiveFixture } from './portal-mock-fixtures';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    saveSettings,
    addXtreamPortal,
    addStalkerPortal,
    openWorkspaceSection,
    waitForXtreamWorkspaceReady,
    waitForStalkerCatalog,
    clickCategoryByNameExact,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';

test('right-click selects title captures and settings scope scan and preview requests', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        // Observe the real preload boundary without opening external streams
        // or invoking OCR. Unit coverage exercises the scan candidate filter.
        await app.electronApp.evaluate(({ ipcMain }) => {
            const requests: { kind: string; names: string[] }[] = [];
            (
                globalThis as unknown as { titleScanRequests: typeof requests }
            ).titleScanRequests = requests;
            ipcMain.removeHandler('OVERLAY_TITLE_SCAN_START');
            ipcMain.handle('OVERLAY_TITLE_SCAN_START', (_event, payload) => {
                requests.push({
                    kind: 'scan',
                    names: payload.channels.map(
                        (channel: { displayName: string }) =>
                            channel.displayName
                    ),
                });
                return { started: true };
            });
            ipcMain.removeHandler('OVERLAY_TITLE_PREVIEW_FRAME');
            ipcMain.handle('OVERLAY_TITLE_PREVIEW_FRAME', (_event, payload) => {
                requests.push({
                    kind: 'preview',
                    names: [payload.channel.displayName],
                });
                return {
                    image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
                    width: 1,
                    height: 1,
                };
            });
        });
        const path = join(dataDir, 'title-scan-groups.m3u');
        writeFileSync(
            path,
            '#EXTM3U\n#EXTINF:-1 group-title="News",Example News\nhttps://stream.example/news.m3u8\n#EXTINF:-1 group-title=" Movies ",Example Cinema\nhttps://stream.example/cinema.m3u8\n'
        );
        await importM3uPlaylistFromNativeDialog(app, path);
        const page = app.mainWindow;
        await waitForM3uCatalog(page);
        await page
            .getByRole('button', { name: /Example Cinema/ })
            .first()
            .click({ button: 'right' });
        await page
            .getByRole('menuitem', { name: 'Add to title captures' })
            .click();
        await page.getByRole('link', { name: 'Open settings' }).click();
        await page
            .locator('[data-test-id="settings-section-overlay-title"]')
            .click();
        const list = page.locator('[data-testid="title-capture-list"]');
        await expect(
            list.getByRole('button', { name: /Example Cinema \(m3u\)/ })
        ).toBeVisible();
        await page
            .getByRole('button', { name: 'Crop configurator', exact: true })
            .click();
        await expect(
            page.getByRole('button', { name: 'Grab frame', exact: true })
        ).toBeEnabled();
        await page
            .getByRole('button', { name: 'Grab frame', exact: true })
            .click();
        await page
            .getByRole('button', { name: 'Scan now', exact: true })
            .click();
        const requests = () =>
            app.electronApp.evaluate(
                () =>
                    (
                        globalThis as unknown as {
                            titleScanRequests: {
                                kind: string;
                                names: string[];
                            }[];
                        }
                    ).titleScanRequests
            );
        await expect.poll(requests).toEqual([
            { kind: 'preview', names: ['Example Cinema'] },
            { kind: 'scan', names: ['Example Cinema'] },
        ]);
        await list
            .getByRole('button', {
                name: 'Remove from title captures: Example Cinema',
                exact: true,
            })
            .click();
        await expect(
            list.getByText(
                'No channels selected. Nothing will be scanned until you add a channel.'
            )
        ).toBeVisible();
        await page
            .getByRole('button', { name: 'Scan now', exact: true })
            .click();
        await expect.poll(requests).toEqual([
            { kind: 'preview', names: ['Example Cinema'] },
            { kind: 'scan', names: ['Example Cinema'] },
        ]);
    } finally {
        await closeElectronApp(app);
    }
});

test('Cancel interrupts an in-flight hidden capture without waiting for its timeout', async ({
    dataDir,
}) => {
    let pendingRequests = 0;
    const server = createServer(() => {
        pendingRequests++;
        /* Keep the synthetic manifest request pending. */
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing local mock address');
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.getByRole('link', { name: 'Open settings' }).click();
        await page
            .locator('[data-test-id="settings-section-overlay-title"]')
            .click();
        await page.evaluate((port) => {
            (
                window as unknown as { syntheticScanComplete: boolean }
            ).syntheticScanComplete = false;
            void window.electron
                .scanOverlayTitles({
                    channels: [
                        {
                            channelKey: 'synthetic-cancel',
                            displayName: 'Example Pending Channel',
                            streamUrl: `http://127.0.0.1:${port}/pending.m3u8`,
                        },
                    ],
                })
                .then(() => {
                    (
                        window as unknown as { syntheticScanComplete: boolean }
                    ).syntheticScanComplete = true;
                });
        }, address.port);
        const cancel = page.getByRole('button', {
            name: 'Cancel scan',
            exact: true,
        });
        await expect(cancel).toBeVisible();
        await expect
            .poll(() => pendingRequests, { timeout: 5000 })
            .toBeGreaterThan(0);
        await cancel.click();
        await expect(cancel).toBeHidden({ timeout: 5000 });
        await expect
            .poll(
                () =>
                    page.evaluate(
                        () =>
                            (
                                window as unknown as {
                                    syntheticScanComplete: boolean;
                                }
                            ).syntheticScanComplete
                    ),
                { timeout: 5000 }
            )
            .toBe(true);
        await expect
            .poll(() =>
                app.electronApp.evaluate(
                    ({ BrowserWindow }) =>
                        BrowserWindow.getAllWindows().filter(
                            (win) => !win.isVisible()
                        ).length
                )
            )
            .toBe(0);
    } finally {
        await closeElectronApp(app);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

for (const provider of ['xtream', 'stalker'] as const) {
    test(`right-click adds a ${provider} live channel to the capture list`, async ({
        dataDir,
        request,
    }) => {
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            if (provider === 'xtream') {
                const fixture = await fetchXtreamLiveFixture(request);
                await addXtreamPortal(page, {
                    username: 'minimal',
                    password: 'minimal',
                });
                await waitForXtreamWorkspaceReady(page);
                await openWorkspaceSection(page, 'Live TV');
                await clickCategoryByNameExact(page, fixture.categoryName);
            } else {
                await addStalkerPortal(page);
                await waitForStalkerCatalog(page);
                await openWorkspaceSection(page, 'Live TV');
                await page.locator('.category-item').first().click();
            }
            const row = page
                .locator('app-channel-list-item .channel-content')
                .first();
            await expect(row).toBeVisible();
            await row.click({ button: 'right' });
            await page
                .getByRole('menuitem', { name: 'Add to title captures' })
                .click();
            await row.click({ button: 'right' });
            await expect(
                page.getByRole('menuitem', {
                    name: 'Remove from title captures',
                })
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await page.getByRole('link', { name: 'Open settings' }).click();
            await page
                .locator('[data-test-id="settings-section-overlay-title"]')
                .click();
            await expect(
                page
                    .locator('[data-testid="title-capture-list"]')
                    .getByRole('button', {
                        name: new RegExp(`\\(${provider}\\)`),
                    })
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
}

test('selected capture channel stays highlighted and supplies the grab and read URLs', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        await app.electronApp.evaluate(({ ipcMain }) => {
            const requests: { kind: string; url: string }[] = [];
            (
                globalThis as unknown as {
                    selectionPreviewRequests: typeof requests;
                }
            ).selectionPreviewRequests = requests;
            const image =
                'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
            ipcMain.removeHandler('OVERLAY_TITLE_PREVIEW_FRAME');
            ipcMain.handle('OVERLAY_TITLE_PREVIEW_FRAME', (_event, payload) => {
                requests.push({ kind: 'grab', url: payload.channel.streamUrl });
                return { image, width: 1, height: 1 };
            });
            ipcMain.removeHandler('OVERLAY_TITLE_TEST_READ');
            let readCount = 0;
            ipcMain.handle('OVERLAY_TITLE_TEST_READ', async (_event, payload) => {
                requests.push({ kind: 'read', url: payload.channel.streamUrl });
                readCount++;
                await new Promise((resolve) => setTimeout(resolve, 600));
                if (readCount === 3) throw new Error('synthetic OCR failure');
                return { image, title: readCount === 1 ? 'Example Title' : null };
            });
        });
        const path = join(dataDir, 'selected-title-capture.m3u');
        writeFileSync(
            path,
            '#EXTM3U\n#EXTINF:-1 group-title="Example",Example News\nhttps://stream.example/news.m3u8\n#EXTINF:-1 group-title="Example",Example Cinema\nhttps://stream.example/cinema.m3u8\n'
        );
        await importM3uPlaylistFromNativeDialog(app, path);
        const page = app.mainWindow;
        await waitForM3uCatalog(page);
        for (const name of ['Example News', 'Example Cinema']) {
            await page
                .getByRole('button', { name: new RegExp(name) })
                .first()
                .click({ button: 'right' });
            await page
                .getByRole('menuitem', { name: 'Add to title captures' })
                .click();
        }
        await page.getByRole('link', { name: 'Open settings' }).click();
        await page
            .locator('[data-test-id="settings-section-overlay-title"]')
            .click();
        const list = page.locator('[data-testid="title-capture-list"]');
        const cinema = list.getByRole('button', {
            name: 'Example Cinema (m3u)',
            exact: true,
        });
        const news = list.getByRole('button', {
            name: 'Example News (m3u)',
            exact: true,
        });
        await cinema.click();
        await expect(cinema).toHaveClass(/selected/);
        await page
            .getByRole('button', { name: 'Crop configurator', exact: true })
            .click();
        await expect(page.getByTestId('title-preview-channel')).toHaveText(
            'Example Cinema'
        );
        await page
            .getByRole('button', { name: 'Grab frame', exact: true })
            .click();
        await page
            .getByRole('button', { name: 'Test read', exact: true })
            .click();
        await expect(page.getByTestId('title-read-progress')).toBeVisible();
        await expect(page.getByTestId('title-read-result')).toHaveText('Text detected: Example Title');
        await expect(cinema).toHaveClass(/selected/);
        await expect(cinema).toHaveAttribute('aria-pressed', 'true');
        await expect(news).toHaveAttribute('aria-pressed', 'false');
        await list.screenshot({
            path: test.info().outputPath('capture-selection-light.png'),
        });
        await page.getByTestId('settings-section-appearance').click();
        await page.getByTestId('DARK_THEME').click();
        await saveSettings(page);
        await page.getByTestId('settings-section-overlay-title').click();
        await expect(cinema).toHaveClass(/selected/);
        await expect(cinema).toHaveAttribute('aria-pressed', 'true');
        await list.screenshot({
            path: test.info().outputPath('capture-selection-dark.png'),
        });
        await news.click();
        await expect(news).toHaveClass(/selected/);
        await expect(cinema).not.toHaveClass(/selected/);
        await expect(page.getByTestId('title-preview-channel')).toHaveText(
            'Example News'
        );
        await page
            .getByRole('button', { name: 'Grab frame', exact: true })
            .click();
        await expect
            .poll(() =>
                app.electronApp.evaluate(
                    () =>
                        (
                            globalThis as unknown as {
                                selectionPreviewRequests: {
                                    kind: string;
                                    url: string;
                                }[];
                            }
                        ).selectionPreviewRequests
                )
            )
            .toEqual([
                { kind: 'grab', url: 'https://stream.example/cinema.m3u8' },
                { kind: 'read', url: 'https://stream.example/cinema.m3u8' },
                { kind: 'grab', url: 'https://stream.example/news.m3u8' },
            ]);
        const readButton = page.getByRole('button', { name: 'Test read', exact: true });
        await readButton.click();
        await expect(page.getByTestId('title-read-progress')).toBeVisible();
        await expect(page.getByTestId('title-read-result')).toHaveText('No title read from this frame');
        await readButton.click();
        await expect(page.getByTestId('title-read-error')).toContainText('Unable to read text.');
        await expect(page.getByTestId('title-read-result')).toHaveCount(0);
        await expect(readButton).toBeEnabled();
    } finally {
        await closeElectronApp(app);
    }
});
