import { closeElectronApp, expect, launchElectronApp, openSettings, openSettingsSection, test } from './electron-test-fixtures';

test.describe('Phase 4 Electron server mode', () => {
    test('@server @electron exposes connection and migration controls', async ({ dataDir }) => {
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'server');
            await expect(app.mainWindow.getByRole('heading', { name: 'Server' })).toBeVisible();
            await expect(app.mainWindow.locator('[data-setting-id="source-server"]')).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});
