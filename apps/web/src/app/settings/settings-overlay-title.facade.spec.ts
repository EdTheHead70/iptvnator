import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { SettingsOverlayTitleFacade } from './settings-overlay-title.facade';
import { SettingsStore } from '../services/settings-store.service';
import { OverlayTitleScanScheduleService } from '@iptvnator/services/overlay-title';

describe('SettingsOverlayTitleFacade', () => {
    let updateSettings: jest.Mock;
    let runNow: jest.Mock;
    let settings: { overlayTitleScanEnabled?: boolean };

    beforeEach(() => {
        settings = {};
        updateSettings = jest.fn().mockResolvedValue(undefined);
        runNow = jest.fn().mockResolvedValue(undefined);

        TestBed.configureTestingModule({
            providers: [
                SettingsOverlayTitleFacade,
                {
                    provide: SettingsStore,
                    useValue: {
                        getSettings: () => settings,
                        updateSettings,
                    },
                },
                {
                    provide: OverlayTitleScanScheduleService,
                    useValue: { runNow },
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: () => () => [],
                    },
                },
            ],
        });
    });

    it('reads the persisted opt-in on init', async () => {
        settings.overlayTitleScanEnabled = true;
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.init();
        expect(facade.enabled()).toBe(true);
    });

    it('persists the toggle', async () => {
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.toggle(true);
        expect(updateSettings).toHaveBeenCalledWith({
            overlayTitleScanEnabled: true,
        });
        expect(facade.enabled()).toBe(true);
    });

    it('delegates scan-now to the scheduler', async () => {
        const facade = TestBed.inject(SettingsOverlayTitleFacade);
        await facade.scanNow();
        expect(runNow).toHaveBeenCalled();
    });
});
