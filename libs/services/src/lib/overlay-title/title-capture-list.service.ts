import { computed, inject, Injectable } from '@angular/core';
import { SettingsStore } from '../settings-store.service';
import {
    titleCaptureTargetKey,
    type TitleCaptureTarget,
} from '@iptvnator/shared/interfaces';

@Injectable({ providedIn: 'root' })
export class TitleCaptureListService {
    private readonly settings = inject(SettingsStore);
    readonly targets = computed(
        () => this.settings.getSettings().overlayTitleCaptureTargets ?? []
    );
    private pending = Promise.resolve();

    contains(target: TitleCaptureTarget): boolean {
        return this.targets().some(
            (entry) =>
                titleCaptureTargetKey(entry) === titleCaptureTargetKey(target)
        );
    }

    setSelected(target: TitleCaptureTarget, selected: boolean): Promise<void> {
        const update = this.pending
            .catch(() => undefined)
            .then(async () => {
                const entries = this.targets().filter(
                    (entry) =>
                        titleCaptureTargetKey(entry) !==
                        titleCaptureTargetKey(target)
                );
                // Construct a fresh allowlisted record; callers cannot persist playback secrets.
                if (selected)
                    entries.push({
                        playlistId: target.playlistId,
                        name: target.name,
                        reference:
                            target.reference.provider === 'm3u'
                                ? {
                                      provider: 'm3u',
                                      version: 1,
                                      urlHash: target.reference.urlHash,
                                  }
                                : {
                                      provider: target.reference.provider,
                                      kind: 'live',
                                      id: target.reference.id,
                                  },
                    });
                await this.settings.updateSettings({
                    overlayTitleCaptureTargets: entries,
                });
            });
        this.pending = update;
        return update;
    }
}
