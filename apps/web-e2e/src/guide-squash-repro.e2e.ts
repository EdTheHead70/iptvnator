import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * THROWAWAY REPRODUCTION for the scope-switch grid squash. Not a regression
 * test yet: it measures row geometry after switching the guide's scope and
 * dumps screenshots, so the mechanism can be identified. Synthetic data only.
 */
const playlistId = 'guide-squash-repro';

const GROUP_SIZES: Record<string, number> = {
    News: 300,
    Sports: 6,
    Movies: 40,
};

function channel(id: string, name: string, group: string) {
    return {
        id,
        name,
        url: `https://guide.example.invalid/${id}.m3u8`,
        group: { title: group },
        tvg: { id: `squash-${id}`, name, url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
    };
}

async function seedPlaylist(page: Page): Promise<void> {
    const items = Object.entries(GROUP_SIZES).flatMap(([group, count]) =>
        Array.from({ length: count }, (_, index) =>
            channel(
                `${group.toLowerCase()}-${index}`,
                `${group} Channel ${index + 1}`,
                group
            )
        )
    );
    await page.route('**/__indexeddb-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__indexeddb-seed__');
    await page.evaluate(
        (items) =>
            new Promise<void>((resolve, reject) => {
                const request = indexedDB.open('iptvnator', 1);
                request.onerror = () => reject(request.error);
                request.onupgradeneeded = () => {
                    const store = request.result.createObjectStore(
                        'playlists',
                        { keyPath: '_id', autoIncrement: false }
                    );
                    for (const name of [
                        '_id',
                        'filename',
                        'title',
                        'count',
                        'playlist',
                        'importDate',
                        'lastUsage',
                        'favorites',
                        'recentlyViewed',
                        'autoRefresh',
                        'url',
                        'filePath',
                    ]) {
                        store.createIndex(name, name, { unique: false });
                    }
                };
                request.onsuccess = () => {
                    const db = request.result;
                    const transaction = db.transaction(
                        'playlists',
                        'readwrite'
                    );
                    transaction.onabort = () => {
                        db.close();
                        reject(transaction.error);
                    };
                    transaction.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    transaction.objectStore('playlists').add({
                        _id: 'guide-squash-repro',
                        title: 'Squash repro',
                        filename: 'squash-repro.m3u',
                        importDate: '2026-01-01T00:00:00.000Z',
                        lastUsage: '2026-01-01T00:00:00.000Z',
                        count: items.length,
                        autoRefresh: false,
                        favorites: [],
                        recentlyViewed: [],
                        playlist: {
                            header: { attrs: {}, raw: '#EXTM3U' },
                            items,
                        },
                    });
                };
            }),
        items
    );
}

/** Minimal electron bridge: just the EPG guide capability surface. */
async function stubEpgBridge(page: Page): Promise<void> {
    // Installed after boot: a bridge present at boot routes the playlist
    // import through Electron IPC this stub does not implement. Capability
    // getters and the bridge both read `window.electron` live.
    await page.evaluate(() => {
        const midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        const dayStart = midnight.getTime();
        const programs = (key: string) =>
            Array.from({ length: 48 }, (_, index) => ({
                start: new Date(dayStart + index * 1_800_000).toISOString(),
                stop: new Date(
                    dayStart + (index + 1) * 1_800_000
                ).toISOString(),
                channel: key,
                title: `${key} show ${index}`,
                desc: null,
                category: 'news',
            }));
        (window as Record<string, unknown>)['electron'] = {
            platform: 'darwin',
            fetchEpg: async () => ({}),
            getChannelPrograms: async () => [],
            checkEpgFreshness: async () => ({}),
            forceFetchEpg: async () => ({}),
            clearEpgData: async () => undefined,
            clearEpgDataForSource: async () => undefined,
            getEpgProgramsForChannels: async (guideWindow: {
                channelIds: string[];
            }) =>
                Object.fromEntries(
                    guideWindow.channelIds
                        .filter((_, index) => index % 3 !== 1)
                        .map((key) => [key, programs(key)])
                ),
            getEpgProgramCoverage: async (guideWindow: {
                channelIds: string[];
            }) =>
                guideWindow.channelIds.filter((_, index) => index % 3 !== 1),
            searchEpgPrograms: async () => [],
        };
    });
}

async function measureRows(page: Page) {
    return page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>(
            'cdk-virtual-scroll-viewport'
        );
        const wrapper = document.querySelector<HTMLElement>(
            '.cdk-virtual-scroll-content-wrapper'
        );
        const spacer = document.querySelector<HTMLElement>(
            '.cdk-virtual-scroll-spacer'
        );
        const rows = [
            ...document.querySelectorAll<HTMLElement>('app-epg-guide-row'),
        ];
        const rects = rows.map((row) => {
            const rect = row.getBoundingClientRect();
            return {
                top: Math.round(rect.top),
                height: Math.round(rect.height),
                styleHeight: row.style.height,
            };
        });
        const overlaps: string[] = [];
        for (let index = 1; index < rects.length; index++) {
            const previous = rects[index - 1];
            const current = rects[index];
            if (current.top < previous.top + previous.height - 1) {
                overlaps.push(
                    `row ${index} top ${current.top} overlaps row ${
                        index - 1
                    } (top ${previous.top}, height ${previous.height})`
                );
            }
        }
        const wrongHeights = rects.filter(
            (rect) => rect.height !== Number.parseInt(rect.styleHeight, 10)
        );
        return {
            count: rects.length,
            heights: [...new Set(rects.map((rect) => rect.height))],
            overlaps,
            wrongHeights: wrongHeights.length,
            firstRowTop: rects[0]?.top ?? null,
            wrapperTransform: wrapper?.style.transform ?? null,
            spacerHeight: spacer
                ? Math.round(spacer.getBoundingClientRect().height)
                : null,
            viewportHeight: viewport
                ? Math.round(viewport.getBoundingClientRect().height)
                : null,
        };
    });
}

test('guide grid geometry after switching scope', async ({ page }) => {
    await page.setViewportSize({ width: 950, height: 620 });
    await seedPlaylist(page);
    await page.goto(`/workspace/playlists/${playlistId}/all`);
    await expect(
        page.getByRole('button', { name: '1. News Channel 1', exact: true })
    ).toBeVisible();
    await stubEpgBridge(page);

    await page
        .locator('.rail-context-region')
        .last()
        .getByRole('link', { name: 'Programme guide' })
        .click();
    const grid = page.locator('[role="grid"]');
    await expect(
        grid.getByText('News Channel 1', { exact: true })
    ).toBeVisible();
    await page.waitForTimeout(1500);

    // Sparse real-world data: hide the channels without programmes.
    await page.locator('.guide-toolbar__toggle').click();
    await page.waitForTimeout(800);

    const before = await measureRows(page);
    console.log('BEFORE SCOPE SWITCH', JSON.stringify(before, null, 2));
    await page.screenshot({ path: '/tmp/guide-squash/before.png' });

    // Play a channel so the docked strip is present, like the desktop app.
    await grid
        .getByRole('button', { name: 'News Channel 1', exact: true })
        .click();
    await page.waitForTimeout(800);

    // Switch the scope to the small group.
    await page
        .getByRole('button', { name: /Channels shown/ })
        .click();
    await page.getByRole('menuitemradio', { name: 'Sports' }).click();
    await expect(grid.getByText('Sports Channel 1')).toBeVisible();
    await page.waitForTimeout(1500);

    const after = await measureRows(page);
    console.log('AFTER SCOPE SWITCH', JSON.stringify(after, null, 2));
    await page.screenshot({ path: '/tmp/guide-squash/after.png' });

    // And back to everything.
    await page.getByRole('button', { name: /Channels shown/ }).click();
    await page.getByRole('menuitemradio', { name: 'All channels' }).click();
    await expect(grid.getByText('News Channel 1', { exact: true })).toBeVisible();
    await page.waitForTimeout(1500);

    const back = await measureRows(page);
    console.log('BACK TO ALL', JSON.stringify(back, null, 2));
    await page.screenshot({ path: '/tmp/guide-squash/back.png' });

    // The empty favorites scope sits between the real ones in the menu.
    for (const scope of ['Favorites', 'News', 'Sports', 'All channels']) {
        await page.getByRole('button', { name: /Channels shown/ }).click();
        // No settle wait: switch again while the previous scope still loads.
        await page.getByRole('menuitemradio', { name: scope }).click();
        await page.waitForTimeout(400);
        const state = await measureRows(page);
        console.log(`SCOPE ${scope}`, JSON.stringify(state));
        if (state.overlaps.length || state.wrongHeights) {
            await page.screenshot({
                path: `/tmp/guide-squash/anomaly-${scope.replace(/\s/g, '-')}.png`,
            });
        }
    }

    // The user's recovery: toggle density compact and back.
    await page
        .getByRole('button', { name: 'Compact rows' })
        .or(page.getByRole('button', { name: 'Comfortable rows' }))
        .click();
    await page.waitForTimeout(700);
    console.log('DENSITY TOGGLED', JSON.stringify(await measureRows(page)));
});
