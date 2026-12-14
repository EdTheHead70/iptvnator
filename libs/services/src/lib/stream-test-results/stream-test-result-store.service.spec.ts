import { Injector } from '@angular/core';
import { StreamTestResultStoreService } from './stream-test-result-store.service';
import { DatabaseService } from '../database-electron.service';
import { RuntimeCapabilitiesService } from '../runtime-capabilities.service';

describe('StreamTestResultStoreService', () => {
    const stored: Record<string, string> = {};

    const databaseService = {
        readAppState: jest.fn(async (key: string) =>
            key in stored ? { value: stored[key] } : { value: null }
        ),
        setAppState: jest.fn(async (key: string, value: string) => {
            stored[key] = value;
            return true;
        }),
    };

    beforeEach(() => {
        stored['stream-test-results-store'] = '';
        stored['hidden-channels-store'] = '';
        databaseService.readAppState.mockClear();
        databaseService.setAppState.mockClear();
    });

    function create(): StreamTestResultStoreService {
        return Injector.create({
            providers: [
                { provide: DatabaseService, useValue: databaseService },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsAppStateStorage: true },
                },
                {
                    provide: StreamTestResultStoreService,
                    useClass: StreamTestResultStoreService,
                },
            ],
        }).get(StreamTestResultStoreService);
    }

    it('records results per playlist and channel and persists them', async () => {
        const store = create();
        await store.recordResults('playlist-1', [
            { url: 'https://example.test/ok', status: 'ok' },
            { url: 'https://example.test/dead', status: 'fail' },
        ]);

        expect(JSON.parse(stored['stream-test-results-store'])).toEqual({
            'playlist-1': {
                'https://example.test/ok': {
                    status: 'ok',
                    checkedAt: expect.any(Number),
                },
                'https://example.test/dead': {
                    status: 'fail',
                    checkedAt: expect.any(Number),
                },
            },
        });

        await store.recordResults('playlist-1', [
            { url: 'https://example.test/dead', status: 'ok' },
        ]);
        const results = store.resultsFor('playlist-1')();
        expect(results['https://example.test/dead'].status).toBe('ok');
        // Channels absent from the run keep their previous status.
        expect(results['https://example.test/ok'].status).toBe('ok');
    });

    it('hides and unhides channels, dropping empty playlists from the store', async () => {
        const store = create();
        await store.hideChannels('playlist-1', ['https://example.test/a']);
        await store.hideChannels('playlist-1', ['https://example.test/b']);
        await store.hideChannels('playlist-2', ['https://example.test/c']);

        expect([...store.hiddenFor('playlist-1')()].sort()).toEqual([
            'https://example.test/a',
            'https://example.test/b',
        ]);

        await store.unhideChannels('playlist-1', ['https://example.test/a']);
        expect(store.hiddenFor('playlist-1')()).toEqual(
            new Set(['https://example.test/b'])
        );

        await store.unhideChannels('playlist-2', ['https://example.test/c']);
        expect(JSON.parse(stored['hidden-channels-store'])).toEqual({
            'playlist-1': ['https://example.test/b'],
        });
    });

    it('withholds writes while storage reads fail so errors cannot wipe state', async () => {
        databaseService.readAppState.mockResolvedValue(null);
        const store = create();
        await store.recordResults('playlist-1', [
            { url: 'https://example.test/ok', status: 'ok' },
        ]);
        await store.hideChannels('playlist-1', ['https://example.test/a']);
        expect(databaseService.setAppState).not.toHaveBeenCalled();

        // Recovery: a later successful read allows writes again.
        databaseService.readAppState.mockResolvedValue({ value: '' });
        await store.recordResults('playlist-1', [
            { url: 'https://example.test/ok', status: 'ok' },
        ]);
        expect(databaseService.setAppState).toHaveBeenCalled();
    });
});
