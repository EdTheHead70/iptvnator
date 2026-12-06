import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { streamSubtitleKey, streamUrlFingerprint } from './stream-subtitle-key';

function playback(
    patch: Partial<ResolvedPortalPlayback>
): ResolvedPortalPlayback {
    return {
        streamUrl: 'https://example.test/live/1.m3u8',
        title: 'Sample channel',
        ...patch,
    };
}

describe('streamSubtitleKey', () => {
    describe('catalog identity', () => {
        it('keys a live channel by playlist, type and catalog id', () => {
            const key = streamSubtitleKey(
                playback({
                    catalogIdentity: {
                        playlistId: 'source-a',
                        type: 'live',
                        id: 1234,
                    },
                })
            );

            expect(key).toBe('source-a|catalog|live|1234');
        });

        it('keys an M3U VOD entry with its own type and string id', () => {
            const key = streamSubtitleKey(
                playback({
                    catalogIdentity: {
                        playlistId: 'source-a',
                        type: 'vod',
                        id: '  channel-7  ',
                    },
                })
            );

            expect(key).toBe('source-a|catalog|vod|channel-7');
        });

        it('survives a refreshed stream URL', () => {
            const identity = {
                playlistId: 'source-a',
                type: 'live' as const,
                id: 1234,
            };

            expect(
                streamSubtitleKey(
                    playback({
                        catalogIdentity: identity,
                        streamUrl: 'https://example.test/live/1.m3u8',
                    })
                )
            ).toBe(
                streamSubtitleKey(
                    playback({
                        catalogIdentity: identity,
                        streamUrl: 'https://example.test/live/2.m3u8',
                    })
                )
            );
        });

        it('prefers the catalog entry over VOD coordinates', () => {
            const key = streamSubtitleKey(
                playback({
                    catalogIdentity: {
                        playlistId: 'source-a',
                        type: 'vod',
                        id: 55,
                    },
                    contentInfo: {
                        playlistId: 'source-a',
                        contentType: 'vod',
                        contentXtreamId: 55,
                    },
                })
            );

            expect(key).toBe('source-a|catalog|vod|55');
        });
    });

    describe('Xtream content identity', () => {
        it('keys a VOD movie by content id', () => {
            const key = streamSubtitleKey(
                playback({
                    streamUrl: 'https://example.test/movie/42.mp4',
                    contentInfo: {
                        playlistId: 'source-a',
                        contentType: 'vod',
                        contentXtreamId: 42,
                    },
                })
            );

            expect(key).toBe('source-a|vod|42');
        });

        it('keys an episode by series, season and episode', () => {
            const key = streamSubtitleKey(
                playback({
                    streamUrl: 'https://example.test/series/900.mkv',
                    contentInfo: {
                        playlistId: 'source-a',
                        contentType: 'episode',
                        contentXtreamId: 900,
                        seriesXtreamId: 7,
                        seasonNumber: 2,
                        episodeNumber: 5,
                    },
                })
            );

            expect(key).toBe('source-a|episode|7:2:5');
        });

        it('keeps episodes of one series distinct and season zero valid', () => {
            const first = streamSubtitleKey(
                playback({
                    contentInfo: {
                        playlistId: 'source-a',
                        contentType: 'episode',
                        contentXtreamId: 900,
                        seriesXtreamId: 7,
                        seasonNumber: 0,
                        episodeNumber: 1,
                    },
                })
            );

            expect(first).toBe('source-a|episode|7:0:1');
            expect(first).not.toBe(
                streamSubtitleKey(
                    playback({
                        contentInfo: {
                            playlistId: 'source-a',
                            contentType: 'episode',
                            contentXtreamId: 901,
                            seriesXtreamId: 7,
                            seasonNumber: 0,
                            episodeNumber: 2,
                        },
                    })
                )
            );
        });

        it('keys a group-less episode by its media id without colliding with VOD', () => {
            const key = streamSubtitleKey(
                playback({
                    contentInfo: {
                        playlistId: 'source-a',
                        contentType: 'episode',
                        contentXtreamId: 42,
                    },
                })
            );

            expect(key).toBe('source-a|episode|42');
            expect(key).not.toBe('source-a|vod|42');
        });
    });

    describe('stream URL fallback', () => {
        it('keys the same URL identically for the same playlist', () => {
            expect(streamSubtitleKey(playback({}), 'source-a')).toBe(
                streamSubtitleKey(playback({}), 'source-a')
            );
        });

        it('keeps the stored key free of the stream URL', () => {
            const key = streamSubtitleKey(
                playback({
                    streamUrl: 'https://example.test/timeshift/7/9.ts',
                }),
                'source-a'
            );

            expect(key).toBe(
                `source-a|stream|${streamUrlFingerprint(
                    'https://example.test/timeshift/7/9.ts'
                )}`
            );
            expect(key).not.toContain('example.test');
        });

        it('differs when the archived programme changes', () => {
            expect(
                streamSubtitleKey(
                    playback({
                        streamUrl: 'https://example.test/timeshift/7/9.ts',
                    }),
                    'source-a'
                )
            ).not.toBe(
                streamSubtitleKey(
                    playback({
                        streamUrl: 'https://example.test/timeshift/8/9.ts',
                    }),
                    'source-a'
                )
            );
        });

        it('scopes an untenanted stream to the empty scope', () => {
            expect(streamSubtitleKey(playback({}))).toBe(
                `|stream|${streamUrlFingerprint(
                    'https://example.test/live/1.m3u8'
                )}`
            );
        });
    });

    describe('playlist isolation', () => {
        it('never lets two playlists share a catalog key', () => {
            const identity = { type: 'live' as const, id: 1234 };

            expect(
                streamSubtitleKey(
                    playback({
                        catalogIdentity: { ...identity, playlistId: 'a' },
                    })
                )
            ).not.toBe(
                streamSubtitleKey(
                    playback({
                        catalogIdentity: { ...identity, playlistId: 'b' },
                    })
                )
            );
        });

        it('never lets two playlists share a content key', () => {
            const content = {
                contentType: 'vod' as const,
                contentXtreamId: 42,
            };

            expect(
                streamSubtitleKey(
                    playback({
                        contentInfo: { ...content, playlistId: 'a' },
                    })
                )
            ).not.toBe(
                streamSubtitleKey(
                    playback({
                        contentInfo: { ...content, playlistId: 'b' },
                    })
                )
            );
        });

        it('never lets two playlists share a fallback key', () => {
            expect(streamSubtitleKey(playback({}), 'a')).not.toBe(
                streamSubtitleKey(playback({}), 'b')
            );
        });

        it('keeps the caller playlist out of an identified key', () => {
            expect(
                streamSubtitleKey(
                    playback({
                        catalogIdentity: {
                            playlistId: 'a',
                            type: 'live',
                            id: 1,
                        },
                    }),
                    'b'
                )
            ).toBe('a|catalog|live|1');
        });
    });
});

describe('streamUrlFingerprint', () => {
    it('is a stable eight-character FNV-1a fingerprint', () => {
        expect(streamUrlFingerprint('https://example.test/live/1.m3u8')).toBe(
            '259f8fb0'
        );
        expect(streamUrlFingerprint('')).toBe('811c9dc5');
    });

    it('differs for URLs that differ only in credentials', () => {
        expect(
            streamUrlFingerprint('https://example.test/live/1.m3u8?u=a')
        ).not.toBe(
            streamUrlFingerprint('https://example.test/live/1.m3u8?u=b')
        );
    });
});
