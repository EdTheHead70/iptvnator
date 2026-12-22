import { ChannelScanPlayback } from '@iptvnator/services';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { LazySnackBar, PlaylistsService, SettingsStore } from '@iptvnator/services';
import type { Channel } from '@iptvnator/shared/interfaces';
import { OverlayTitleScanSchedulerService } from './overlay-title-scan-scheduler.service';

describe('One-channel title scan', () => {
    const original = window.electron;
    const channel = {
        url: 'https://example.test/two',
        name: 'Sample Two',
        tvg: { id: 'sample-two' },
        http: { 'user-agent': 'Sample', referrer: 'https://example.test/' },
    } as Channel;
    const profile = { scale: 4 };
    let scan: jest.Mock;
    let notify: jest.Mock;
    let scheduler: OverlayTitleScanSchedulerService;

    beforeEach(() => {
        scan = jest.fn().mockResolvedValue({ detected: 1 });
        notify = jest.fn();
        window.electron = { scanOverlayTitles: scan } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { selectSignal: () => () => [channel] } },
                { provide: PlaylistsService, useValue: null },
                { provide: LazySnackBar, useValue: { open: notify } },
                { provide: SettingsStore, useValue: {
                    overlayTitleScanEnabled: () => true,
                    overlayTitleCaptureTargets: () => [channel.url],
                    overlayTitleProfile: () => profile,
                    overlayTitleEpgHours: () => 6,
                } },
            ],
        });
        scheduler = TestBed.inject(OverlayTitleScanSchedulerService);
    });

    afterEach(() => { jest.useRealTimers(); window.electron = original; });

    it('borrows playback only for a context scan and always returns it', async () => {
        const resume = jest.fn();
        const interrupt = jest.fn(() => ({sessionId: 'session-1', resume}));
        TestBed.inject(ChannelScanPlayback).register(interrupt);
        await scheduler.scanNow();
        expect(interrupt).not.toHaveBeenCalled();
        const pending = scheduler.scanChannel(channel);
        expect(scan).toHaveBeenLastCalledWith(expect.objectContaining({ interruptedSessionId: 'session-1' }));
        expect(resume).not.toHaveBeenCalled();
        await scheduler.scanChannel(channel);
        expect(interrupt).toHaveBeenCalledTimes(1);
        await pending;
        expect(resume).toHaveBeenCalledTimes(1);
        scan.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce({cancelled:true});
        await scheduler.scanChannel(channel);
        await scheduler.scanChannel(channel);
        expect(resume).toHaveBeenCalledTimes(3);
    });

    it('rechecks an automatic scan after playback frees the connection', async () => {
        jest.useFakeTimers();
        scan.mockResolvedValueOnce({ limited: true });
        await scheduler.scanNow();
        expect(scheduler.scanning()).toBe(false);
        expect(scheduler.scanLog().join()).toContain('Waiting for a free stream');
        await jest.advanceTimersByTimeAsync(30000);
        expect(scan).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(30000);
        expect(scan).toHaveBeenCalledTimes(2);
    });

    it('warns without queuing manual scans when playback has priority', async () => {
        jest.useFakeTimers();
        scan.mockResolvedValue({ limited: true });
        await scheduler.scanNow(undefined, undefined, true);
        await scheduler.scanChannel(channel);
        expect(notify.mock.calls.at(-1)[0]).toContain('Stream limit');
        await jest.advanceTimersByTimeAsync(30000);
        expect(scan).toHaveBeenCalledTimes(2);
    });

    it('shares the scan lock, saved crop and EPG duration even with scheduling off', async () => {
        jest.spyOn(TestBed.inject(SettingsStore), 'overlayTitleScanEnabled').mockReturnValue(false);
        const pending = scheduler.scanChannel(channel);
        expect(scheduler.scanning()).toBe(true);
        await scheduler.scanChannel(channel);
        await pending;
        expect(scan).toHaveBeenCalledTimes(1);
        expect(scan).toHaveBeenCalledWith({
            profile, epgHours: 6, maxStreams: 1,
            channels: [{
                channelKey: 'sample-two', displayName: 'Sample Two', streamUrl: channel.url,
                userAgent: 'Sample', referer: 'https://example.test/',
            }],
        });
        expect(scheduler.scanning()).toBe(false);
    });

    it('reports an unreadable frame and recovers after a bridge error', async () => {
        scan.mockRejectedValueOnce(new Error('Synthetic error')).mockResolvedValueOnce({ detected: 0 });
        await scheduler.scanChannel(channel);
        expect(scheduler.scanning()).toBe(false);
        expect(notify.mock.calls[notify.mock.calls.length - 1]?.[0]).toContain('failed');
        await scheduler.scanChannel(channel);
        expect(notify.mock.calls[notify.mock.calls.length - 1]?.[0]).toContain('No title detected');
    });
});
