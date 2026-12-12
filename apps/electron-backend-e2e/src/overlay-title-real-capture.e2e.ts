import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import {
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
    waitForM3uCatalog,
    workspaceRoot,
} from './electron-test-fixtures';

// Real synthetic H.264 media: no mocked preview IPC or browser player.
test('captures real frames, correlates band replies and reports unavailable previews', async ({
    dataDir,
}) => {
    test.setTimeout(45000);
    const hits: string[] = [];
    let allowCors = false;
    const server = createServer((request, response) => {
        let name = new URL(
            request.url ?? '/',
            'http://localhost'
        ).pathname.slice(1);
        if (name === 'portal-stream') name = 'white-0.ts';
        if (!/^(white|blue)(\.m3u8|-[0-2]\.ts)$/.test(name)) {
            response.writeHead(404).end();
            return;
        }
        hits.push(name);
        response.setHeader(
            'Content-Type',
            name.endsWith('.m3u8')
                ? 'application/vnd.apple.mpegurl'
                : 'video/mp2t'
        );
        if (allowCors) response.setHeader('Access-Control-Allow-Origin', '*');
        response.end(
            readFileSync(
                join(
                    __dirname,
                    'fixtures/title-capture',
                    name.endsWith('.ts') ? `${name}.bin` : name
                )
            )
        );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing local server address');
    const origin = `http://127.0.0.1:${address.port}`;
    const app = await launchElectronApp(dataDir);
    try {
        for (const [name, luminance] of [
            ['white.m3u8', 255],
            ['blue.m3u8', 29],
            ['white-0.ts', 255],
            ['blue-0.ts', 29],
            ['portal-stream', 255],
        ] as const) {
            const result = await app.mainWindow.evaluate(
                async ({ origin, name }) =>
                    window.electron.previewOverlayTitleFrame({
                        channel: {
                            channelKey: `synthetic-${name}`,
                            displayName: `Example ${name}`,
                            streamUrl: `${origin}/${name}`,
                        },
                    }),
                { origin, name }
            );
            expect(result.width).toBe(320);
            expect(result.height).toBe(180);
            const png = PNG.sync.read(
                Buffer.from(result.image.split(',')[1], 'base64')
            );
            const pixel = png.data[(90 * png.width + 160) * 4];
            expect(Math.abs(pixel - luminance)).toBeLessThan(5);
            expect(hits).toContain(
                name === 'portal-stream'
                    ? 'white-0.ts'
                    : name.endsWith('.m3u8')
                      ? name.replace('.m3u8', '-0.ts')
                      : name
            );
        }
        // Exercise the real sandboxed page's multi-frame reply without requiring OCR assets.
        allowCors = true;
        const band = await app.electronApp.evaluate(
            async ({ BrowserWindow, ipcMain }, { origin, captureDir }) => {
                const win = new BrowserWindow({
                    show: false,
                    webPreferences: {
                        contextIsolation: true,
                        sandbox: true,
                        nodeIntegration: false,
                        backgroundThrottling: false,
                        preload: `${captureDir}/preload.js`,
                        partition: 'synthetic-band-capture-test',
                    },
                });
                try {
                    await win.loadFile(`${captureDir}/index.html`);
                    return await new Promise<{
                        requestId: string;
                        frames: {
                            width: number;
                            height: number;
                            length: number;
                        }[];
                    }>((resolve, reject) => {
                        const timeout = setTimeout(() => {
                            cleanup();
                            reject(new Error('synthetic band reply timeout'));
                        }, 8000);
                        const onFrames = (
                            event: Electron.IpcMainEvent,
                            reply: {
                                requestId: string;
                                frames: {
                                    data: Uint8ClampedArray;
                                    width: number;
                                    height: number;
                                }[];
                            }
                        ) => {
                            if (event.sender.id !== win.webContents.id) return;
                            cleanup();
                            resolve({
                                requestId: reply.requestId,
                                frames: reply.frames.map((frame) => ({
                                    width: frame.width,
                                    height: frame.height,
                                    length: frame.data.length,
                                })),
                            });
                        };
                        const cleanup = () => {
                            clearTimeout(timeout);
                            ipcMain.removeListener(
                                'OVERLAY_CAPTURE_FRAMES',
                                onFrames
                            );
                        };
                        ipcMain.on('OVERLAY_CAPTURE_FRAMES', onFrames);
                        win.webContents.send('OVERLAY_CAPTURE_REQUEST', {
                            requestId: 'synthetic-band-request',
                            mode: 'band',
                            streamUrl: `${origin}/white.m3u8`,
                            profile: {
                                id: 'synthetic',
                                crop: {
                                    xFrac: 0,
                                    yFrac: 0,
                                    wFrac: 0.5,
                                    hFrac: 0.5,
                                },
                                scale: 1,
                                stability: { grabs: 2, grabDelayMs: 0 },
                            },
                        });
                    });
                } finally {
                    win.destroy();
                }
            },
            {
                origin,
                captureDir: join(
                    workspaceRoot,
                    'dist/apps/electron-backend/overlay-capture'
                ),
            }
        );
        expect(band).toEqual({
            requestId: 'synthetic-band-request',
            frames: [
                { width: 160, height: 90, length: 57600 },
                { width: 160, height: 90, length: 57600 },
            ],
        });
        const path = join(dataDir, 'real-capture.m3u');
        writeFileSync(
            path,
            `#EXTM3U\n#EXTINF:-1 group-title="Example",Example White\n${origin}/white.m3u8\n#EXTINF:-1 group-title="Example",Example Unavailable\n${origin}/unavailable.m3u8\n`
        );
        await importM3uPlaylistFromNativeDialog(app, path);
        const page = app.mainWindow;
        await waitForM3uCatalog(page);
        for (const name of ['Example White', 'Example Unavailable']) {
            await page
                .getByRole('button', { name: new RegExp(name) })
                .first()
                .click({ button: 'right' });
            await page
                .getByRole('menuitem', { name: 'Add to title captures' })
                .click();
        }
        await page.getByRole('link', { name: 'Open settings' }).click();
        await page.getByTestId('settings-section-overlay-title').click();
        const list = page.locator('[data-testid="title-capture-list"]');
        await list
            .getByRole('button', { name: 'Example White (m3u)', exact: true })
            .click();
        await page
            .getByRole('button', { name: 'Crop configurator', exact: true })
            .click();
        await page
            .getByRole('button', { name: 'Grab frame', exact: true })
            .click();
        const image = page.locator('app-overlay-title-configurator img.frame');
        await expect(image).toBeVisible();
        await expect
            .poll(() =>
                image.evaluate((img) => (img as HTMLImageElement).naturalWidth)
            )
            .toBe(320);
        await list
            .getByRole('button', {
                name: 'Example Unavailable (m3u)',
                exact: true,
            })
            .click();
        await page
            .getByRole('button', { name: 'Grab frame', exact: true })
            .click();
        await expect(page.getByTestId('title-capture-error')).toHaveText(
            'Unable to capture a frame from the selected channel.'
        );
        await expect(
            page.getByRole('button', { name: 'Grab frame', exact: true })
        ).toBeEnabled();
    } finally {
        await closeElectronApp(app);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
