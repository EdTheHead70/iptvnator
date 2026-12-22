import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    openWorkspaceSection,
    restartElectronApp,
    saveSettings,
    sourceRowByTitle,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';

test('failed channel visibility survives restart, supports retesting and never hides unverified rows', async ({
    dataDir,
}) => {
    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        const file = join(dataDir, 'visibility-test.m3u');
        writeFileSync(
            file,
            '#EXTM3U\n' +
                ['Missing', 'Recovering', 'Unverified']
                    .map(
                        (name) =>
                            '#EXTINF:-1 group-title="Sample",' +
                            name +
                            '\nhttps://example.test/' +
                            name
                    )
                    .join('\n')
        );
        await importM3uPlaylistFromNativeDialog(app, file);
        await waitForM3uCatalog(page);
        await openWorkspaceSection(page, 'Groups');
        const eye = page.getByRole('button', { name: 'Show hidden channels' });
        await expect(eye).toBeVisible();
        const manual = page
            .locator('.channel-name')
            .filter({ hasText: 'Missing' });
        await manual.click({ button: 'right' });
        await page
            .getByRole('menuitem', { name: 'Hide channel', exact: true })
            .click();
        await expect(manual).toHaveCount(0);
        await openWorkspaceSection(page, 'All channels');
        await expect(manual).toHaveCount(0);
        await eye.click();
        await expect(manual).toBeVisible();
        await manual.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Unhide channel' }).click();
        await eye.click();
        await expect(manual).toBeVisible();
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        const toggle = page.getByRole('switch', {
            name: 'Automatically hide failed channels',
        });
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await saveSettings(page);
        const openGroup = async () => {
            await openSources(page);
            await sourceRowByTitle(page, 'visibility-test').first().click();
            await waitForM3uCatalog(page);
            await openWorkspaceSection(page, 'Groups');
        };
        await openGroup();
        await app.electronApp.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('STREAM_PROBE_URL');
            ipcMain.handle('STREAM_PROBE_URL', (_, { url }) => ({
                url,
                status: url.endsWith('Recovering')
                    ? 407
                    : url.endsWith('Unverified')
                      ? 0
                      : 404,
            }));
        });
        const closeResult = async (count: number) => {
            const dialog = page.getByRole('dialog');
            await expect(
                dialog.getByText(count + ' / ' + count + ' checked')
            ).toBeVisible();
            await dialog
                .getByRole('button', { name: 'Close', exact: true })
                .click();
        };
        const checkGroup = async (first = false) => {
            await page
                .locator('.group-nav-item')
                .first()
                .click({ button: 'right' });
            await page
                .getByRole('menuitem', { name: 'Test all channels in group' })
                .click();
            await expect(
                page
                    .locator('[data-status="fail"]')
                    .getByText('Proxy authentication required')
            ).toBeVisible();
            if (first)
                await expect(
                    page.getByText(
                        'Auto-hide requires 2 failed checks per channel.',
                        { exact: false }
                    )
                ).toBeVisible();
            await closeResult(3);
        };
        const row = (name: string) =>
            page.locator('.channel-name').filter({ hasText: name });
        await checkGroup(true);
        await expect(row('Missing')).toBeVisible();
        await expect(row('Recovering')).toBeVisible();
        await checkGroup();
        await expect(row('Missing')).toHaveCount(0);
        await expect(row('Recovering')).toHaveCount(0);
        await expect(row('Unverified')).toBeVisible();
        await expect(page.locator('.group-nav-item').first()).toContainText(
            '2 hidden'
        );
        app = await restartElectronApp(app, dataDir);
        page = app.mainWindow;
        await openGroup();
        await expect(row('Unverified')).toBeVisible();
        await expect(row('Missing')).toHaveCount(0);
        await expect(row('Recovering')).toHaveCount(0);
        await app.electronApp.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('STREAM_PROBE_URL');
            ipcMain.handle('STREAM_PROBE_URL', (_, { url }) => ({
                url,
                status: 200,
            }));
        });
        await page
            .getByRole('button', { name: 'Show hidden channels' })
            .click();
        await expect(page.locator('.hidden-by-test')).toHaveCount(2);
        await row('Missing').click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Unhide channel' }).click();
        await expect(page.locator('.hidden-by-test')).toHaveCount(1);
        await row('Recovering').click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Retest channel' }).click();
        await closeResult(1);
        await expect(page.locator('.hidden-by-test')).toHaveCount(0);
        await expect(row('Recovering')).toBeVisible();
    } finally {
        await closeElectronApp(app);
    }
});
