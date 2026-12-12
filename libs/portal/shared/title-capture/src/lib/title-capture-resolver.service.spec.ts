import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DatabaseService, PlaylistsService } from '@iptvnator/services';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { TitleCaptureResolverService } from './title-capture-resolver.service';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';

describe('TitleCaptureResolverService', () => {
    let playlist: Record<string, unknown> | undefined;
    let resolve: jest.Mock;
    beforeEach(() => {
        resolve = jest
            .fn()
            .mockResolvedValue({
                streamUrl: 'https://stream.example/current',
                title: 'Example',
                headers: { Cookie: 'synthetic-cookie' },
            });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylist: () => of(playlist) },
                },
                { provide: DatabaseService, useValue: { getContentByXtreamId: jest.fn().mockResolvedValue({ epg_channel_id: 'example.guide' }) } },
                {
                    provide: StreamResolverService,
                    useValue: { resolvePlayback: resolve },
                },
            ],
        });
    });
    it.each(['xtream', 'stalker'] as const)(
        'resolves %s live identity from its owning playlist and passes transient headers',
        async (provider) => {
            playlist = {
                serverUrl: 'https://portal.example',
                username: 'example-user',
                macAddress: '00:1A:79:00:00:01',
            };
            const result = await TestBed.inject(
                TitleCaptureResolverService
            ).resolve({
                playlistId: 'example-source',
                name: 'Example',
                reference: { provider, kind: 'live', id: '42' },
            });
            expect(resolve).toHaveBeenCalledWith(
                expect.objectContaining({
                    playlistId: 'example-source',
                    sourceType: provider,
                    contentType: 'live',
                    ...(provider === 'xtream'
                        ? { xtreamId: 42 }
                        : { stalkerId: '42' }),
                })
            );
            expect(result).toMatchObject({
                headers: { Cookie: 'synthetic-cookie' },
            });
            expect(result?.channelKey).toContain('example-source');
            if (provider === 'xtream') expect(result?.epgChannelId).toBe('example.guide');
        }
    );
    it('rehydrates M3U by hash after a rename instead of saving or trusting a stream snapshot', async () => {
        const url = 'https://stream.example/current.m3u8';
        playlist = {
            userAgent: 'Example Agent',
            playlist: {
                items: [
                    {
                        id: 'current',
                        name: 'Renamed',
                        url,
                        group: { title: 'Movies' },
                        tvg: { id: 'example-epg' },
                    },
                ],
            },
        };
        const result = await TestBed.inject(
            TitleCaptureResolverService
        ).resolve({
            playlistId: 'example-source',
            name: 'Old name',
            reference: await m3uFavoriteReference(url),
        });
        expect(result).toMatchObject({
            channelKey: 'example-epg',
            displayName: 'Renamed',
            streamUrl: url,
            userAgent: 'Example Agent',
        });
        expect(resolve).not.toHaveBeenCalled();
    });
    it('does not resolve a deleted playlist', async () => {
        playlist = undefined;
        await expect(
            TestBed.inject(TitleCaptureResolverService).resolve({
                playlistId: 'deleted',
                name: 'Example',
                reference: { provider: 'stalker', kind: 'live', id: '42' },
            })
        ).resolves.toBeNull();
        expect(resolve).not.toHaveBeenCalled();
    });
});
