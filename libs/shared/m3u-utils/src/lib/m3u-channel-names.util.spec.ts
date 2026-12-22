import { trimM3uChannelNames } from './m3u-channel-names.util';
import { parse } from 'iptv-playlist-parser';
import { ParsedPlaylist } from '@iptvnator/shared/interfaces';
import { createPlaylistObject } from './playlist.utils';

describe('M3U imported channel names', () => {
    it.each(['  ', '\t', '\u00a0'])(
        'trims outer %j while preserving inner spaces and metadata',
        (padding) => {
            const parsed = parse(
                `#EXTM3U\n#EXTINF:-1 tvg-id="  epg-id  " tvg-name="${padding}BBC  News${padding}" group-title=" News ",${padding}BBC  News${padding}\nhttps://example.test/live`
            ) as unknown as ParsedPlaylist;
            const original = structuredClone(parsed);
            const channel = createPlaylistObject('Playlist', parsed).playlist
                .items[0];
            expect(channel.name).toBe('BBC  News');
            expect(channel.tvg.name).toBe('BBC  News');
            expect(channel.tvg.id).toBe(original.items[0].tvg.id);
            expect(channel.group).toEqual(original.items[0].group);
            expect(channel.url).toBe('https://example.test/live');
            expect(channel.raw).toBe(original.items[0].raw);
            expect(parsed).toEqual(original);
        }
    );
});

describe('sparse channel name fields', () => {
    it('preserves missing fields and non-string metadata', () => {
        expect(
            trimM3uChannelNames({ url: 'test', tvg: { id: 'epg' } })
        ).toEqual({ url: 'test', tvg: { id: 'epg' } });
        expect(trimM3uChannelNames({ name: null, tvg: null })).toEqual({
            name: null,
            tvg: null,
        });
        expect(
            trimM3uChannelNames({ name: '   ', tvg: { name: '\t' } })
        ).toEqual({ name: '', tvg: { name: '' } });
    });
});

it('recovers escaped quotes, commas and the following movie tag on import and saved entries', () => {
    const raw = String.raw`#EXTINF:-1 tvg-name="He said \"Yes\", again" type="movie" group-title="Cinema",Film, Part 2`;
    const parsed = parse(
        '#EXTM3U\n' + raw + '\nhttps://example.test/123'
    ) as unknown as ParsedPlaylist;
    const original = parsed.items[0];
    expect(trimM3uChannelNames(original, true).tvg.name).toBe(
        original.tvg.name
    );
    const imported = createPlaylistObject('Test', parsed).playlist.items[0];
    for (const item of [trimM3uChannelNames(original), imported]) {
        expect(item.tvg.name).toBe('He said "Yes", again');
        expect(item.name).toBe('Film, Part 2');
        expect(item.raw).toBe(original.raw);
    }
    expect(imported.type).toBe('movie');
});
