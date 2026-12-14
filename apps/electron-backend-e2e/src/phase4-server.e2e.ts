import { closeElectronApp, expect, launchElectronApp, openSettings, openSettingsSection, test } from './electron-test-fixtures';

test.describe('Phase 4 Electron server mode', () => {
    test('@server @electron exposes connection and migration controls', async ({ dataDir }) => {
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'server');
            await expect(app.mainWindow.getByText('IPTVnator server address*')).toBeVisible();
            await expect(app.mainWindow.getByText('Access token (optional)')).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});
