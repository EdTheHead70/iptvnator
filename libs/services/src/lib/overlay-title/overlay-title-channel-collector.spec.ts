import type { Channel } from '@iptvnator/shared/interfaces';
import {
    collectScanCandidateChannels,
    overlayTitleChannelKey,
} from './overlay-title-channel-collector';

function channel(
    id: string,
    overrides: Partial<Channel> = {}
): Channel {
    return {
        id,
        name: `Channel ${id}`,
        url: `http://example.org/${id}`,
        group: { title: 'News' },
        tvg: { id: `tvg-${id}`, name: `tvg-${id}`, url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': 'UA', origin: 'example.org' },
        radio: 'false',
        ...overrides,
    } as unknown as Channel;
}

describe('collectScanCandidateChannels', () => {
    it('keeps live channels with a lookup key', () => {
        const candidates = collectScanCandidateChannels([
            channel('a'),
            channel('b'),
        ]);
        expect(candidates.map((c) => c.id)).toEqual(['a', 'b']);
    });

    it('drops radio channels', () => {
        const candidates = collectScanCandidateChannels([
            channel('radio', { radio: 'true' }),
            channel('tv'),
        ]);
        expect(candidates.map((c) => c.id)).toEqual(['tv']);
    });

    it('drops channels whose key is already excluded', () => {
        const candidates = collectScanCandidateChannels(
            [channel('a'), channel('b')],
            new Set(['tvg-a'])
        );
        expect(candidates.map((c) => c.id)).toEqual(['b']);
    });

    it('drops channels with an empty lookup key', () => {
        const candidates = collectScanCandidateChannels([
            channel('blank', {
                name: ' ',
                tvg: { id: ' ', name: ' ', url: '', logo: '', rec: '' },
            }),
            channel('tv'),
        ]);
        expect(candidates.map((c) => c.id)).toEqual(['tv']);
    });

    it('derives the scan key from the same lookup chain', () => {
        expect(overlayTitleChannelKey(channel('a'))).toBe('tvg-a');
    });

    it('restricts candidates to the selected groups when any are chosen', () => {
        const channels = [
            channel('a', { group: { title: 'News' } }),
            channel('b', { group: { title: ' Movies ' } }),
            channel('c', { group: { title: '  ' } }),
        ];
        expect(
            collectScanCandidateChannels(
                channels,
                new Set(),
                new Set(['Movies'])
            ).map((c) => c.id)
        ).toEqual(['b']);
        // An empty selection scans every group.
        expect(
            collectScanCandidateChannels(channels, new Set(), new Set()).map(
                (c) => c.id
            )
        ).toEqual(['a', 'b', 'c']);
    });
});
