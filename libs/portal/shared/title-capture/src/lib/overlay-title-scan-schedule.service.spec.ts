import { TestBed } from '@angular/core/testing';
import type { TitleCaptureTarget } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { OverlayTitleScanScheduleService } from './overlay-title-scan-schedule.service';
import {
    RESOLVE_TITLE_CAPTURE,
    SCAN_SETTINGS_PROVIDER,
} from '@iptvnator/services/overlay-title-tokens';

const targets: TitleCaptureTarget[] = ['m3u', 'xtream', 'stalker'].map(
    (provider) => ({
        playlistId: `example-${provider}`,
        name: `Example ${provider}`,
        reference:
            provider === 'm3u'
                ? { provider, version: 1, urlHash: 'abc' }
                : {
                      provider: provider as 'xtream' | 'stalker',
                      kind: 'live',
                      id: '42',
                  },
    })
);
describe('OverlayTitleScanScheduleService capture list', () => {
    let scan: jest.Mock;
    let resolve: jest.Mock;
    let entries: TitleCaptureTarget[];
    let previous: unknown;
    const host = window as unknown as { electron?: unknown };
    beforeEach(() => {
        previous = host.electron;
        scan = jest.fn().mockResolvedValue({ started: true });
        resolve = jest.fn(async (target) => ({
            channelKey: target.name,
            displayName: target.name,
            streamUrl: 'https://stream.example/live.m3u8',
        }));
        host.electron = { scanOverlayTitles: scan };
        entries = [...targets];
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                { provide: RESOLVE_TITLE_CAPTURE, useValue: resolve },
                {
                    provide: SCAN_SETTINGS_PROVIDER,
                    useValue: () => ({
                        enabled: true,
                        profile: null,
                        groups: {},
                        targets: entries,
                    }),
                },
            ],
        });
    });
    afterEach(() => {
        host.electron = previous;
    });
    it('resolves and captures only explicit entries from all three providers', async () => {
        await TestBed.inject(OverlayTitleScanScheduleService).runNow();
        expect(
            resolve.mock.calls.map(([target]) => target.reference.provider)
        ).toEqual(['m3u', 'xtream', 'stalker']);
        expect(scan.mock.calls.map(([payload]) => payload.playlistId)).toEqual(
            targets.map((target) => target.playlistId)
        );
        expect(
            scan.mock.calls.every(([payload]) => payload.channels.length === 1)
        ).toBe(true);
    });
    it('opens nothing when the list is empty', async () => {
        entries = [];
        await TestBed.inject(OverlayTitleScanScheduleService).runNow();
        expect(resolve).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
    });
    it('cancels while resolving and discards a late result without opening more streams', async () => {
        let complete!: (value: unknown) => void;
        resolve.mockImplementationOnce(
            () =>
                new Promise((done) => {
                    complete = done;
                })
        );
        const scheduler = TestBed.inject(OverlayTitleScanScheduleService);
        const run = scheduler.runNow();
        await Promise.resolve();
        scheduler.stopScanPass();
        await run;
        complete({
            channelKey: 'late',
            streamUrl: 'https://stream.example/late',
        });
        await Promise.resolve();
        expect(scan).not.toHaveBeenCalled();
        expect(resolve).toHaveBeenCalledTimes(1);
    });
    it('stops waiting for an in-flight capture on cancel and skips remaining entries', async () => {
        scan.mockImplementationOnce(() => new Promise(() => undefined));
        const scheduler = TestBed.inject(OverlayTitleScanScheduleService);
        const run = scheduler.runNow();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        expect(scan).toHaveBeenCalledTimes(1);
        scheduler.stopScanPass();
        await run;
        expect(scan).toHaveBeenCalledTimes(1);
    });
});
