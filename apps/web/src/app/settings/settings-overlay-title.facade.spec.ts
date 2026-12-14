import { LOWER_LEFT_BAND_PROFILE } from '@iptvnator/playback/overlay-title';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    Settings,
    TitleCaptureTarget,
} from '@iptvnator/shared/interfaces';
import { SettingsOverlayTitleFacade } from './settings-overlay-title.facade';
import { SettingsStore } from '../services/settings-store.service';
import {
    RESOLVE_TITLE_CAPTURE,
    TITLE_CAPTURE_SCHEDULER,
} from '@iptvnator/services/overlay-title-tokens';

const first: TitleCaptureTarget = {
    playlistId: 'example-xtream',
    name: 'Example Cinema',
    reference: { provider: 'xtream', kind: 'live', id: '42' },
};
const second: TitleCaptureTarget = {
    playlistId: 'example-stalker',
    name: 'Example News',
    reference: { provider: 'stalker', kind: 'live', id: '42' },
};
describe('SettingsOverlayTitleFacade capture selection', () => {
    let settings: ReturnType<typeof signal<Partial<Settings>>>;
    let runNow: jest.Mock;
    let stop: jest.Mock;
    let resolve: jest.Mock;
    let originalBridge: unknown;
    const host = window as unknown as { electron?: unknown };
    beforeEach(() => {
        originalBridge = host.electron;
        settings = signal<Partial<Settings>>({
            overlayTitleCaptureTargets: [first, second],
        });
        runNow = jest.fn().mockResolvedValue(undefined);
        stop = jest.fn();
        resolve = jest.fn(async (target) => ({
            channelKey: target.name,
            displayName: target.name,
            streamUrl: `https://stream.example/${target.reference.provider}`,
        }));
        TestBed.configureTestingModule({
            providers: [
                SettingsOverlayTitleFacade,
                {
                    provide: SettingsStore,
                    useValue: {
                        getSettings: settings,
                        updateSettings: async (patch: Partial<Settings>) =>
                            settings.update((value) => ({
                                ...value,
                                ...patch,
                            })),
                    },
                },
                {
                    provide: TITLE_CAPTURE_SCHEDULER,
                    useValue: { current: { runNow, stopScanPass: stop } },
                },
                { provide: RESOLVE_TITLE_CAPTURE, useValue: resolve },
            ],
        });
    });
    afterEach(() => {
        TestBed.inject(SettingsOverlayTitleFacade).dispose();
        host.electron = originalBridge;
    });
    it('resolves the selected capture target for preview and removes it without touching another source', async () => {
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(second);
        expect(facade.sampleChannel()?.displayName).toBe(second.name);
        await facade.removeCaptureTarget(second);
        expect(facade.captureTargets()).toEqual([first]);
        expect(facade.sampleChannel()?.displayName).toBe(first.name);
    });
    it('does not fall back to scanning a group or arbitrary channel when the list is empty', async () => {
        settings.set({ overlayTitleCaptureTargets: [] });
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.refreshSampleChannel();
        expect(facade.sampleChannel()).toBeNull();
        expect(resolve).not.toHaveBeenCalled();
    });
    it('shows cancellation while resolving and clears the running state immediately', async () => {
        let finish!: () => void;
        runNow.mockImplementation(
            () =>
                new Promise<void>((done) => {
                    finish = done;
                })
        );
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        const run = facade.scanNow();
        expect(facade.scanning()).toBe(true);
        await facade.cancel();
        expect(stop).toHaveBeenCalled();
        expect(facade.scanning()).toBe(false);
        finish();
        await run;
    });
    it('shows Cancel when settings opens during an automatic scan', () => {
        const running = signal(true);
        TestBed.overrideProvider(TITLE_CAPTURE_SCHEDULER, {
            useValue: {
                current: { runNow, stopScanPass: stop, scanning: running },
            },
        });
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        TestBed.tick();
        expect(facade.scanning()).toBe(true);
        running.set(false);
        TestBed.tick();
        expect(facade.scanning()).toBe(false);
    });
    it('resolves the selected channel again for every grab and test read', async () => {
        const preview = jest.fn().mockResolvedValue({
            image: 'data:image/png;base64,fresh-preview',
            width: 1,
            height: 1,
        });
        const read = jest.fn().mockResolvedValue({ title: 'Example Title' });
        host.electron = {
            previewOverlayTitleFrame: preview,
            testReadOverlayTitle: read,
        };
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(second);
        resolve.mockResolvedValueOnce({
            displayName: second.name,
            channelKey: 'second',
            streamUrl: 'https://stream.example/fresh-preview',
        });
        await facade.grabPreview();
        expect(resolve).toHaveBeenLastCalledWith(second);
        expect(preview).toHaveBeenCalledWith({
            channel: expect.objectContaining({
                streamUrl: 'https://stream.example/fresh-preview',
            }),
        });
        resolve.mockResolvedValueOnce({
            displayName: second.name,
            channelKey: 'second',
            streamUrl: 'https://stream.example/fresh-read',
        });
        await facade.testRead(LOWER_LEFT_BAND_PROFILE);
        expect(read).toHaveBeenCalledWith({
            channel: expect.objectContaining({
                streamUrl: 'https://stream.example/fresh-read',
            }),
            profile: LOWER_LEFT_BAND_PROFILE,
        });
        expect(facade.sampleChannel()?.displayName).toBe(second.name);
    });

    it('does not send a capture for an old selection whose URL finishes resolving late', async () => {
        const preview = jest.fn().mockResolvedValue({
            image: 'data:image/png;base64,unused',
            width: 1,
            height: 1,
        });
        host.electron = { previewOverlayTitleFrame: preview };
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(first);
        let finish!: (channel: unknown) => void;
        resolve.mockImplementationOnce(
            () =>
                new Promise((done) => {
                    finish = done;
                })
        );
        const pending = facade.grabPreview();
        await facade.selectCaptureTarget(second);
        finish({
            streamUrl: 'https://stream.example/old',
            displayName: first.name,
        });
        await pending;
        expect(preview).not.toHaveBeenCalled();
        expect(facade.sampleChannel()?.displayName).toBe(second.name);
        expect(facade.loadingPreview()).toBe(false);
    });

    it('does not replace the new preview with a late image from a previous selection', async () => {
        let finish!: (frame: unknown) => void;
        const preview = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise((done) => {
                        finish = done;
                    })
            )
            .mockResolvedValue({
                image: 'data:image/png;base64,second-image',
                width: 1,
                height: 1,
            });
        host.electron = { previewOverlayTitleFrame: preview };
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(first);
        const pending = facade.grabPreview();
        await Promise.resolve();
        await Promise.resolve();
        expect(preview).toHaveBeenCalledTimes(1);
        await facade.selectCaptureTarget(second);
        await facade.grabPreview();
        finish({
            image: 'data:image/png;base64,old-image',
            width: 1,
            height: 1,
        });
        await pending;
        expect(facade.previewUrl()).toBe('data:image/png;base64,second-image');
        expect(facade.sampleChannel()?.displayName).toBe(second.name);
    });
    it('surfaces invalid or failed preview replies without leaving an empty busy state', async () => {
        const preview = jest
            .fn()
            .mockResolvedValueOnce({ error: 'synthetic failure' })
            .mockRejectedValueOnce(new Error('synthetic failure'));
        host.electron = { previewOverlayTitleFrame: preview };
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(first);
        await facade.grabPreview();
        expect(facade.captureFailed()).toBe(true);
        expect(facade.loadingPreview()).toBe(false);
        await facade.grabPreview();
        expect(facade.captureFailed()).toBe(true);
        expect(facade.loadingPreview()).toBe(false);
        await facade.selectCaptureTarget(second);
        expect(facade.captureFailed()).toBe(false);
    });
    it('distinguishes a completed empty read from OCR failure and resets on selection', async () => {
        const read = jest
            .fn()
            .mockResolvedValueOnce({ title: null })
            .mockRejectedValueOnce(new Error('synthetic OCR failure'));
        host.electron = { testReadOverlayTitle: read };
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.selectCaptureTarget(first);
        await facade.testRead(LOWER_LEFT_BAND_PROFILE);
        expect(facade.readResult()).toBe('');
        expect(facade.readFailed()).toBe(false);
        expect(facade.reading()).toBe(false);
        await facade.testRead(LOWER_LEFT_BAND_PROFILE);
        expect(facade.readResult()).toBeNull();
        expect(facade.readFailed()).toBe(true);
        expect(facade.captureFailed()).toBe(false);
        expect(facade.reading()).toBe(false);
        await facade.selectCaptureTarget(second);
        expect(facade.readFailed()).toBe(false);
    });
});
