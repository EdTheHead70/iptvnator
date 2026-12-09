import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

/**
 * Regression guard for the sandboxed-preload bridge: the preload runs with
 * `sandbox: true` whenever the frame-copy experiment is off, and Electron's
 * sandboxed preload forbids loading `node:module`. A top-level `node:module`
 * require in the preload bundle therefore killed preload evaluation entirely,
 * which silently removed `window.electron` — every renderer IPC fell back to
 * web-mode fetches (CORS: "Failed to fetch") and settings stopped syncing.
 * Resolving Node's require lazily keeps the preload loadable in both modes.
 */
test('preload exposes the electron bridge in the renderer', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        await expect(
            app.mainWindow.evaluate(() => !!window.electron)
        ).resolves.toBe(true);
    } finally {
        await closeElectronApp(app);
    }
});
