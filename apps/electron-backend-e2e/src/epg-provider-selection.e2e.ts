import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';

test('@epg @electron provider choices default to non-Rogers channels and require a selection', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'epg');
        await page
            .locator('[data-test-id="toggle-super-sports-pak"] button')
            .click();
        const group = page.getByRole('group', {
            name: 'Super Sports Pak providers',
        });
        const provider = (name: string) =>
            group.getByRole('checkbox', { name });
        await expect(provider('Rogers')).not.toBeChecked();
        await expect(provider('Eastlink')).toBeChecked();
        await provider('Cogeco').uncheck();
        await provider('Telus').uncheck();
        await expect(provider('Eastlink')).toBeDisabled();
        await provider('Rogers').check();
        await provider('Eastlink').uncheck();
        await expect(provider('Rogers')).toBeDisabled();
    } finally {
        await closeElectronApp(app);
    }
});
