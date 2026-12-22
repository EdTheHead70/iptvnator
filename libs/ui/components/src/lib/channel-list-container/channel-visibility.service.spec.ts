import {
    Channel,
    DEFAULT_STREAM_TESTING_SETTINGS,
} from '@iptvnator/shared/interfaces';
import { ChannelVisibilityService } from './channel-visibility.service';

describe('M3U channel test history', () => {
    const channel = { url: 'https://example.test/sample' } as Channel;
    const config = { ...DEFAULT_STREAM_TESTING_SETTINGS, hideFailed: true };
    let store: ChannelVisibilityService;

    it('forgets persisted and cached history when the playlist is deleted', () => {
        store.hide('one', channel);
        store.clearPlaylist('one');
        expect(store.hidden('one', channel)).toBe(false);
        expect(new ChannelVisibilityService().hidden('one', channel)).toBe(
            false
        );
    });

    beforeEach(() => {
        localStorage.clear();
        store = new ChannelVisibilityService();
    });
    afterEach(() => localStorage.clear());

    it('isolates automatic failures for entries with different request headers', () => {
        const variant = {
            ...channel,
            http: { ...channel.http, origin: 'https://example.test' },
        };
        store.apply('one', new Map([[variant, 'fail']]), {
            ...config,
            failureThreshold: 1,
        });
        expect(store.hidden('one', variant)).toBe(true);
        expect(store.hidden('one', channel)).toBe(false);
    });

    it('hides immediately without another failure and restores on a successful retest', () => {
        store.apply('one', new Map([[channel, 'fail']]), config);
        expect(store.hidden('one', channel)).toBe(false);
        store.hideFailedNow('one', [channel]);
        store = new ChannelVisibilityService();
        expect(store.hidden('one', channel)).toBe(true);
        store.apply('one', new Map([[channel, 'ok']]), config);
        expect(store.hidden('one', channel)).toBe(false);
    });

    it('keeps a manual hide across reloads and successful probes until explicitly restored', () => {
        store.hide('one', channel);
        store = new ChannelVisibilityService();
        store.apply('one', new Map([[channel, 'ok']]), config);
        expect(store.visible('one', [channel])).toEqual([]);
        expect(store.visible('two', [channel])).toEqual([channel]);
        store.unhide('one', channel);
        expect(store.visible('one', [channel])).toEqual([channel]);
    });

    it('counts duplicate URLs once and retains the streak across playlist refresh and restart', () => {
        store.apply(
            'one',
            new Map([
                [channel, 'fail'],
                [{ ...channel }, 'fail'],
            ]),
            config
        );
        expect(store.hidden('one', channel)).toBe(false);
        expect(JSON.stringify(localStorage)).not.toContain(channel.url);
        store = new ChannelVisibilityService();
        store.apply('one', new Map([[{ ...channel }, 'fail']]), config);
        expect(store.count('one', [channel])).toBe(1);
        expect(store.visible('one', [channel])).toEqual([]);
        expect(store.hidden('two', channel)).toBe(false);
        store.toggle('one');
        expect(store.visible('one', [channel])).toEqual([channel]);
        store.unhide('one', channel);
        expect(new ChannelVisibilityService().hidden('one', channel)).toBe(
            false
        );
    });

    it('resets after success and respects opt-out for both hiding and recovery', () => {
        const fail = new Map([[channel, 'fail' as const]]);
        const ok = new Map([[channel, 'ok' as const]]);
        store.apply('one', fail, DEFAULT_STREAM_TESTING_SETTINGS);
        store.apply('one', fail, config);
        expect(store.hidden('one', channel)).toBe(false);
        store.apply('one', ok, config);
        store.apply('one', fail, config);
        expect(store.hidden('one', channel)).toBe(false);
        store.apply('one', fail, config);
        store.apply('one', ok, { ...config, restoreRecovered: false });
        expect(store.hidden('one', channel)).toBe(true);
        store.apply('one', ok, config);
        expect(store.hidden('one', channel)).toBe(false);
    });
});
