import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '../settings-store.service';
import { TitleCaptureListService } from './title-capture-list.service';
import type {
    Settings,
    TitleCaptureTarget,
} from '@iptvnator/shared/interfaces';
describe('TitleCaptureListService', () => {
    it('deduplicates within a source, preserves colliding provider IDs across sources, and saves no stream secrets', async () => {
        const settings = signal<Partial<Settings>>({});
        TestBed.configureTestingModule({
            providers: [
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
            ],
        });
        const list = TestBed.inject(TitleCaptureListService);
        const target: TitleCaptureTarget = {
            playlistId: 'one',
            name: 'Example',
            reference: { provider: 'xtream', kind: 'live', id: '42' },
        };
        await Promise.all([
            list.setSelected(target, true),
            list.setSelected({ ...target, playlistId: 'two' }, true),
        ]);
        await list.setSelected(
            {
                ...target,
                streamUrl: 'https://stream.example/secret',
            } as TitleCaptureTarget,
            true
        );
        expect(list.targets()).toHaveLength(2);
        expect(JSON.stringify(settings())).not.toContain('secret');
        await list.setSelected(target, false);
        expect(list.targets().map((entry) => entry.playlistId)).toEqual([
            'two',
        ]);
    });
});
