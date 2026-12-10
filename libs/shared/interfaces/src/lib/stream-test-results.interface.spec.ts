import {
    isWellFormedHiddenChannelsStore,
    isWellFormedStreamTestResultStore,
    normalizeHiddenChannelsStore,
    normalizeStreamTestResultStore,
} from './stream-test-results.interface';

describe('stream-test-results stores', () => {
    it('normalizes well-formed stores unchanged', () => {
        const results = {
            'playlist-1': {
                'https://example.test/a': { status: 'ok', checkedAt: 5 },
            },
        };
        expect(normalizeStreamTestResultStore(results)).toEqual(results);
        expect(
            normalizeHiddenChannelsStore({ 'playlist-1': ['https://x'] })
        ).toEqual({ 'playlist-1': ['https://x'] });
    });

    it('rejects malformed payloads as empty stores', () => {
        expect(normalizeStreamTestResultStore('nope')).toEqual({});
        expect(normalizeStreamTestResultStore({ p: { u: 'bad' } })).toEqual({});
        expect(
            normalizeStreamTestResultStore({
                p: { u: { status: 'bogus', checkedAt: 1 } },
            })
        ).toEqual({});
        expect(normalizeHiddenChannelsStore(null)).toEqual({});
        expect(normalizeHiddenChannelsStore({ p: [42] })).toEqual({});
    });

    it('guards report well-formedness', () => {
        expect(
            isWellFormedStreamTestResultStore({
                p: { u: { status: 'fail', checkedAt: 0 } },
            })
        ).toBe(true);
        expect(isWellFormedHiddenChannelsStore({ p: [] })).toBe(true);
        expect(isWellFormedHiddenChannelsStore({ p: 'nope' })).toBe(false);
    });
});
