import { closeElectronApp, expect, launchElectronApp, openSettings, openSettingsSection, test } from './electron-test-fixtures';

test.describe('Phase 4 Electron server mode', () => {
    test('@server @electron exposes connection and migration controls', async ({ dataDir }) => {
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'server');
            await expect(app.mainWindow.getByText('Electron server storage')).toBeVisible();
            await expect(app.mainWindow.getByText('Move local playlists to server')).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});
