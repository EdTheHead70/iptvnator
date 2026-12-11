import { inject, Injectable, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import type { OverlayTitleScanProgress } from '@iptvnator/shared/interfaces';
import type { OverlayTitleProfile } from '@iptvnator/playback/overlay-title';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import type { Channel } from '@iptvnator/shared/interfaces';
import { selectChannels, selectPlaylistId } from '@iptvnator/m3u-state';
import { SettingsStore } from '../services/settings-store.service';
import { OverlayTitleScanScheduleService } from '@iptvnator/services/overlay-title';
import {
    collectScanCandidateChannels,
    overlayTitleChannelKey,
} from '@iptvnator/services/overlay-title';

/**
 * Renderer-side state for the on-screen title scan settings section.
 * Forwards commands to the Electron bridge and mirrors scan progress;
 * the scan itself runs in the main process.
 */
@Injectable()
export class SettingsOverlayTitleFacade {
    private readonly settingsStore = inject(SettingsStore);
    private readonly scheduler = inject(OverlayTitleScanScheduleService);
    private readonly store = inject(Store);

    /** First channel without EPG data, used for preview and test reads. */
    readonly sampleChannel = signal<OverlayTitleScanChannel | null>(null);

    readonly enabled = signal(false);
    readonly scanning = signal(false);
    readonly progress = signal<OverlayTitleScanProgress | null>(null);
    readonly previewUrl = signal<string | null>(null);
    readonly loadingPreview = signal(false);
    readonly reading = signal(false);
    readonly readResult = signal<string | null>(null);
    /** The crop profile persisted by a previous configurator session. */
    readonly savedProfile = signal<OverlayTitleProfile | null>(null);

    private progressUnsubscribe: (() => void) | null = null;

    async init(): Promise<void> {
        this.enabled.set(
            this.settingsStore.getSettings().overlayTitleScanEnabled === true
        );
        this.refreshGroups();
        this.savedProfile.set(
            (this.settingsStore.getSettings().overlayTitleProfile as
                | OverlayTitleProfile
                | undefined) ?? null
        );
        const subscribe = window.electron?.onOverlayTitleScanProgress;
        this.progressUnsubscribe ??=
            typeof subscribe === 'function'
                ? subscribe.call(window.electron, (progress) => {
                      this.progress.set(progress);
                      this.scanning.set(!progress.done);
                  })
                : null;
    }

    /**
     * Chooses the channel the crop configurator previews. Computed on
     * demand (not at init): the playlist store may not be hydrated when
     * settings open. Also refreshes the group picker for the playlist.
     */
    refreshSampleChannel(): void {
        this.refreshGroups();
        this.sampleChannel.set(this.pickSampleChannel());
    }

    /** Group titles of the active playlist's scan-eligible channels. */
    readonly groups = signal<string[]>([]);
    /** Groups the scan restricts itself to for the active playlist. */
    readonly selectedGroups = signal<ReadonlySet<string>>(new Set());

    private activePlaylistId(): string | null {
        try {
            return this.store.selectSignal(selectPlaylistId)() ?? null;
        } catch {
            return null;
        }
    }

    private refreshGroups(): void {
        try {
            const playlistId = this.activePlaylistId();
            const channels = this.store.selectSignal(selectChannels)() as
                | Channel[]
                | undefined;
            if (!playlistId || !channels) {
                this.groups.set([]);
                this.selectedGroups.set(new Set());
                return;
            }
            const titles = new Set<string>();
            for (const channel of collectScanCandidateChannels(channels)) {
                const title = channel.group?.title?.trim();
                if (title) titles.add(title);
            }
            this.groups.set([...titles].sort());
            const saved =
                this.settingsStore.getSettings().overlayTitleScanGroups?.[
                    playlistId
                ] ?? [];
            this.selectedGroups.set(new Set(saved));
        } catch {
            this.groups.set([]);
        }
    }

    /** Adds or removes a group from the active playlist's scan scope. */
    async toggleGroup(group: string): Promise<void> {
        const playlistId = this.activePlaylistId();
        if (!playlistId) {
            return;
        }
        const next = new Set(this.selectedGroups());
        if (next.has(group)) {
            next.delete(group);
        } else {
            next.add(group);
        }
        this.selectedGroups.set(next);
        const all = {
            ...this.settingsStore.getSettings().overlayTitleScanGroups,
        };
        if (next.size === 0) {
            delete all[playlistId];
        } else {
            all[playlistId] = [...next];
        }
        await this.settingsStore.updateSettings({
            overlayTitleScanGroups: all,
        });
    }

    private pickSampleChannel(): OverlayTitleScanChannel | null {
        try {
            const selected = this.selectedGroups();
            const channels = collectScanCandidateChannels(
                this.store.selectSignal(selectChannels)() as Channel[],
                new Set(),
                selected.size > 0 ? selected : undefined
            );
            const channel = channels[0];
            if (!channel) {
                return null;
            }
            return {
                channelKey: overlayTitleChannelKey(channel),
                displayName: channel.name,
                streamUrl: channel.url,
                userAgent: channel.http?.['user-agent'] ?? null,
                referer: channel.http?.referrer ?? null,
                origin: channel.http?.origin ?? null,
            };
        } catch {
            return null;
        }
    }

    async toggle(enabled: boolean): Promise<void> {
        if (!enabled) {
            // Disabling stops the running operation: it would keep opening
            // streams and writing guide data for a feature that is now off.
            this.cancel();
        }
        this.enabled.set(enabled);
        await this.settingsStore.updateSettings({
            overlayTitleScanEnabled: enabled,
        });
    }

    async scanNow(): Promise<void> {
        await this.scheduler.runNow();
    }

    /**
     * Drops the persistent progress listener. The facade is provided by the
     * settings component; without this, every settings visit would register
     * another listener that keeps the destroyed facade alive.
     */
    dispose(): void {
        this.progressUnsubscribe?.();
        this.progressUnsubscribe = null;
    }

    async cancel(): Promise<void> {
        // Stop the multi-playlist pass too, not only the current channel.
        this.scheduler.stopScanPass();
        const cancel = window.electron?.cancelOverlayTitleScan;
        if (typeof cancel === 'function') {
            await cancel.call(window.electron);
        }
    }

    /** Persists the configurator's profile with the renderer settings. */
    async saveProfile(profile: OverlayTitleProfile): Promise<void> {
        await this.settingsStore.updateSettings({
            overlayTitleProfile: JSON.parse(JSON.stringify(profile)),
        });
        // Reopening the configurator during this visit must start from the
        // crop just saved, not the value captured at init.
        this.savedProfile.set(profile);
    }

    async grabPreview(channel: OverlayTitleScanChannel): Promise<void> {
        const preview = window.electron?.previewOverlayTitleFrame;
        if (typeof preview !== 'function') {
            return;
        }
        this.loadingPreview.set(true);
        try {
            const frame = await preview.call(window.electron, {
                channel,
            });
            this.previewUrl.set(frame.image);
        } finally {
            this.loadingPreview.set(false);
        }
    }

    async testRead(
        channel: OverlayTitleScanChannel,
        profile: OverlayTitleProfile
    ): Promise<void> {
        const testRead = window.electron?.testReadOverlayTitle;
        if (typeof testRead !== 'function') {
            return;
        }
        this.reading.set(true);
        this.readResult.set(null);
        try {
            const result = await testRead.call(window.electron, {
                channel,
                profile,
            });
            this.readResult.set(result.title ?? '');
        } finally {
            this.reading.set(false);
        }
    }
}
