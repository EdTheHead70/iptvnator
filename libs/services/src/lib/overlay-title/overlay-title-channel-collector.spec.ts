import { Channel } from '@iptvnator/shared/interfaces';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import {
    OverlayTitleChannelCollector,
} from './overlay-title-channel-collector';

const makeChannel = (
    id: string,
    overrides: Partial<Channel> = {}
): Channel =>
    ({
        id,
        name: `Channel ${id}`,
        url: `http://example.org/${id}`,
        group: { title: 'News' },
        tvg: { id: `tvg-${id}`, name: `tvg-${id}`, url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': 'UA', origin: 'example.org' },
        radio: 'false',
        ...overrides,
    }) as unknown as Channel;

describe('OverlayTitleChannelCollector', () => {
    it('selects channels whose lookup key has no entry in the EPG map', () => {
        const collector = new OverlayTitleChannelCollector({
            channelEpgMap: () => new Map(),
        });
        const known = makeChannel('known');
        const unknown = makeChannel('unknown');

        const result = collector.collectChannelsWithoutEpg([known, unknown]);

        expect(result.map((c) => c.id)).toEqual(['known', 'unknown']);
    });

    it('skips channels with an empty lookup key (nothing to resolve)', () => {
        const collector = new OverlayTitleChannelCollector({
            channelEpgMap: () => new Map(),
        });
        const blank = makeChannel('blank', {
            name: ' ',
            tvg: { id: ' ', name: ' ', url: '', logo: '', rec: '' },
        });
        expect(resolveChannelEpgLookupKey(blank)).toBe('');

        const result = collector.collectChannelsWithoutEpg([blank]);

        expect(result).toEqual([]);
    });

    it('selects Xtream channels that carry no epgChannelId', () => {
        const collector = new OverlayTitleChannelCollector({
            channelEpgMap: () => new Map(),
        });
        const xtream = makeChannel('x1', {
            type: 'xtream',
            epgChannelId: null,
        } as Partial<Channel>);

        const result = collector.collectChannelsWithoutEpg([xtream]);

        expect(result.map((c) => c.id)).toEqual(['x1']);
    });
});
