import { Injector } from '@angular/core';
import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';

it('retires cached mappings and guide lookups when the native guide commits new data', () => {
    const original = window.electron;
    let changed!: () => void;
    const unsubscribe = jest.fn();
    window.electron = {
        onEpgDataChanged: (callback: () => void) => {
            changed = callback;
            return unsubscribe;
        },
    } as unknown as typeof window.electron;
    const injector = Injector.create({
        providers: [EpgPreferencesService, EpgSourceSettingsService],
    });
    try {
        const source = injector.get(EpgSourceSettingsService);
        const listener = jest.fn();
        source.changed$.subscribe(listener);
        const before = source.revision();
        changed();
        expect(source.revision()).toBe(before + 1);
        expect(listener).toHaveBeenCalledTimes(1);
    } finally {
        injector.destroy();
        window.electron = original;
    }
    expect(unsubscribe).toHaveBeenCalledTimes(1);
});
