import { buildPortalRailLinks } from './portal-rail-links';

describe('buildPortalRailLinks', () => {
    it('builds Xtream links with scoped tooltip labels when downloads are supported', () => {
        const links = buildPortalRailLinks({
            provider: 'xtreams',
            playlistId: 'xtream-1',
            supportsDownloads: true,
            workspace: false,
        });

        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'live',
            'series',
        ]);
        expect(links.secondary.map((link) => link.section)).toEqual([
            'recently-added',
            'search',
            'downloads',
        ]);

        expect(links.primary[0]?.tooltip).toBe('Movies (this playlist)');
        expect(links.secondary[2]?.tooltip).toBe('Downloads (this playlist)');
    });

    it('builds workspace Xtream content links on web without downloads', () => {
        const links = buildPortalRailLinks({
            provider: 'xtreams',
            playlistId: 'xtream-web',
            supportsDownloads: false,
            workspace: true,
        });

        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'live',
            'series',
        ]);
        expect(links.secondary.map((link) => link.section)).toEqual([
            'recently-added',
            'search',
        ]);
        expect(
            links.secondary.some((link) => link.section === 'downloads')
        ).toBe(false);
    });

    it('builds workspace Stalker links with scoped tooltip labels on web', () => {
        const links = buildPortalRailLinks({
            provider: 'stalker',
            playlistId: 'portal-1',
            supportsDownloads: false,
            workspace: true,
        });

        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'itv',
            'radio',
            'series',
        ]);
        expect(links.secondary.map((link) => link.section)).toEqual(['search']);

        expect(links.primary[1]?.tooltip).toBe('Live TV (this playlist)');
        expect(links.primary[2]?.tooltip).toBe('Radio (this playlist)');
        expect(links.secondary[0]?.tooltip).toBe('Search (this playlist)');
        expect(
            links.secondary.some((link) => link.section === 'downloads')
        ).toBe(false);
    });

    it('builds M3U playlist links with scoped tooltip labels', () => {
        const links = buildPortalRailLinks({
            provider: 'playlists',
            playlistId: 'm3u-1',
            supportsDownloads: true,
            workspace: true,
        });

        expect(links.primary).toEqual([
            {
                icon: 'tv',
                tooltip: 'All channels (this playlist)',
                path: ['/workspace', 'playlists', 'm3u-1', 'all'],
                exact: true,
                section: 'all',
            },
            {
                icon: 'folder',
                tooltip: 'Groups (this playlist)',
                path: ['/workspace', 'playlists', 'm3u-1', 'groups'],
                exact: true,
                section: 'groups',
            },
            ...[
                {
                    section: 'live',
                    icon: 'live_tv',
                    tooltip: 'Live TV (this playlist)',
                },
                {
                    section: 'series',
                    icon: 'tv',
                    tooltip: 'Series (this playlist)',
                },
                {
                    section: 'vod',
                    icon: 'movie',
                    tooltip: 'Movies (this playlist)',
                },
            ].map((link) => ({
                ...link,
                path: ['/workspace', 'playlists', 'm3u-1', link.section],
                exact: true,
            })),
        ]);
        // The guide is not a channel list: it keeps its own group below the
        // divider the rail draws between the two.
        expect(links.secondary).toEqual([
            {
                icon: 'grid_view',
                tooltip: 'Programme guide (this playlist)',
                path: ['/workspace', 'playlists', 'm3u-1', 'guide'],
                exact: true,
                section: 'guide',
            },
        ]);
    });
});
