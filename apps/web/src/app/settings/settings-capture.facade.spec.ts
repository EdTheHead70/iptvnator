import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { Store } from '@ngrx/store';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import { SettingsCaptureFacade } from './settings-capture.facade';
import { SettingsCaptureSectionComponent } from './settings-capture-section.component';

describe('Capture channel selection', () => {
    const originalElectron = window.electron;
    const first = 'https://example.test/one';
    const second = 'https://example.test/two';
    const enabled = signal([first, second]);
    let facade: SettingsCaptureFacade;
    let capture: jest.Mock;
    let read: jest.Mock;

    beforeEach(() => {
        enabled.set([first, second]);
        capture = jest.fn().mockResolvedValue([]);
        read = jest.fn().mockResolvedValue({ title: 'Sample' });
        window.electron = {
            captureOverlayTitleFrame: capture,
            testReadOverlayTitle: read,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                SettingsCaptureFacade,
                { provide: Store, useValue: { selectSignal: () => signal([{ url: first }, { url: second }]) } },
                { provide: SettingsStore, useValue: { overlayTitleCaptureTargets: enabled } },
                { provide: PlaylistsService, useValue: null },
            ],
        });
        facade = TestBed.inject(SettingsCaptureFacade);
    });

    it('discards late grabs and reads after returning to the same channel', async () => {
        facade.selectChannel(first);
        const grab = facade.grab({});
        facade.selectChannel(second);
        facade.selectChannel(first);
        await grab;
        expect(facade.captureError()).toBeNull();

        facade.previewUrl.set('preview');
        let resolveOld!: (result: { title: string }) => void;
        read.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
        const oldRead = facade.testRead({});
        facade.selectChannel(second);
        facade.selectChannel(first);
        facade.previewUrl.set('new preview');
        read.mockResolvedValueOnce({ title: 'New' });
        await facade.testRead({});
        resolveOld({ title: 'Stale' });
        await oldRead;
        expect(read).toHaveBeenCalledTimes(2);
        expect(facade.readResult()).toBe('New');
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('never falls back to the first channel for empty or removed selections', async () => {
        await facade.grab({});
        facade.selectChannel(second);
        facade.previewUrl.set('preview');
        enabled.set([first]);
        expect(facade.selectedChannelUrl()).toBeNull();
        await facade.grab({});
        await facade.testRead({});
        expect(capture).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
    });

    it('grabs the selected channel and ignores replies after clearing it', async () => {
        facade.selectChannel(second);
        const pending = facade.grab({});
        facade.selectChannel('');
        await pending;
        await facade.grab({});
        expect(capture).toHaveBeenCalledTimes(1);
        expect(capture.mock.calls[0][0].channel.streamUrl).toBe(second);
        expect(facade.captureError()).toBeNull();
        expect(facade.previewUrl()).toBeNull();
    });

    it('disables Grab frame until selection and keeps Scan now independent', () => {
        const fixture = TestBed.createComponent(SettingsCaptureSectionComponent);
        const fb = new FormBuilder();
        fixture.componentRef.setInput('form', fb.group({
            overlayTitleScanEnabled: true,
            overlayTitleScanOnStartup: true,
            overlayTitleScanIntervalMinutes: 60,
            overlayTitleEpgHours: 24,
            overlayTitleProfile: fb.group({
                regions: fb.group({ title: fb.group({ minConfidence: 50, retryCount: 2 }) }),
            }),
        }));
        fixture.componentRef.setInput('channels', facade.availableChannels());
        fixture.detectChanges();
        const [grab, testRead, scan] = fixture.nativeElement.querySelectorAll('.capture-preview-actions button');
        expect(grab.disabled).toBe(true);
        expect(scan.disabled).toBe(false);
        fixture.componentRef.setInput('selectedChannelUrl', second);
        fixture.detectChanges();
        expect(grab.disabled).toBe(false);
        expect(testRead.disabled).toBe(true);
    });
});
