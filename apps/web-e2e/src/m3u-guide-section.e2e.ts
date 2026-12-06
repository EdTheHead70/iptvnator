import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The guide is the playlist rail's only section that is not a channel list:
 * it opens the multi-channel programme guide with nothing playing and carries
 * its own programme search.
 */
const playlistId = 'guide-section-playlist';

/** A v1 record the application upgrades, so the playlist renders as imported. */
function channel(id: string, name: string) {
    return {
        id,
        name,
        url: `https://guide.example.invalid/${id}.m3u8`,
        group: { title: 'News' },
        tvg: { id: `guide-${id}`, name, url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
    };
}

async function seedPlaylist(page: Page): Promise<void> {
    // Seed before Angular boots so the application opens the stored playlist.
    await page.route('**/__indexeddb-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__indexeddb-seed__');
    await page.evaluate(
        ({ id, items }) =>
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
                        _id: id,
                        title: 'Guide section',
                        filename: 'guide-section.m3u',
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
        {
            id: playlistId,
            items: [
                channel('guide-channel-1', 'Guide Channel One'),
                channel('guide-channel-2', 'Guide Channel Two'),
            ],
        }
    );
}

test('@epg @web the guide section opens the playlist guide without playback', async ({
    page,
}) => {
    await seedPlaylist(page);
    await page.goto(`/workspace/playlists/${playlistId}/all`);
    await expect(
        page.getByRole('button', { name: 'Guide Channel One' })
    ).toBeVisible();

    // It is its own group in the rail: the channel-list links first, then the
    // divider, then the guide.
    const contextRegion = page.locator('.rail-context-region');
    const divider = contextRegion.locator('.rail-divider');
    await expect(divider).toHaveCount(1);
    // A line nobody sees is not a separator: 1px at the region's former 0.25
    // opacity of the outline variant left both groups reading as one column.
    const alpha = await divider.evaluate((element) => {
        const value = getComputedStyle(element).backgroundColor;
        const alphaOf = value.match(/\/\s*([\d.]+)\s*\)/);
        return alphaOf ? Number(alphaOf[1]) : 1;
    });
    expect(alpha).toBeGreaterThanOrEqual(0.3);
    await expect(divider).toBeVisible();
    const guideLink = contextRegion
        .locator('nav.rail-links')
        .last()
        .getByRole('link', { name: 'Programme guide' });
    await expect(guideLink).toBeVisible();
    await guideLink.click();
    await expect(page).toHaveURL(
        new RegExp(`/workspace/playlists/${playlistId}/guide$`)
    );

    // Nothing is playing, so the rows can only come from the playlist.
    const grid = page.locator('[role="grid"]');
    await expect(grid.getByText('Guide Channel One')).toBeVisible();
    await expect(grid.getByText('Guide Channel Two')).toBeVisible();
    await expect(page.getByPlaceholder('Search programmes…')).toBeVisible();

    // Escape is the guide's own close chord; nothing is playing, so there is
    // no docked strip carrying a Close button.
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(
        new RegExp(`/workspace/playlists/${playlistId}/all$`)
    );
});
