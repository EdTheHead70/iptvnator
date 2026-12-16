import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectChannels } from '@iptvnator/m3u-state';
import { SettingsStore } from '@iptvnator/services';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';

@Injectable({ providedIn: 'root' })
export class OverlayTitleScanSchedulerService {
    private readonly store = inject(Store);
    private readonly settings = inject(SettingsStore);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly destroyRef = inject(DestroyRef);
    private timer: number | undefined;
    private running = false;
    private startupRun = false;
    private initializing = false;
    readonly scanning = signal(false);

    start(): void {
        if (!window.electron?.scanOverlayTitles || this.timer !== undefined || this.initializing) return;
        this.initializing = true;
        void this.settings.loadSettings().catch(() => undefined).then(() => {
            this.initializing = false;
            if (this.timer === undefined) this.schedule();
        });
        this.destroyRef.onDestroy(() => this.stop());
    }

    private schedule(): void {
        if (this.settings.overlayTitleScanOnStartup?.() !== false && !this.startupRun) {
            this.startupRun = true;
            window.setTimeout(() => void this.scanNow(), 5_000);
        }
        const minutes = Math.max(5, Number(this.settings.overlayTitleScanIntervalMinutes?.() ?? 60));
        this.timer = window.setInterval(() => void this.scanNow(), minutes * 60_000);
    }

    async scanNow(profileOverride?: unknown, epgHoursOverride?: number): Promise<void> {
        const scanOverlayTitles = window.electron?.scanOverlayTitles;
        if (!scanOverlayTitles || this.running || this.settings.overlayTitleScanEnabled?.() !== true) return;
        const targets = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const loaded = this.store.selectSignal(selectChannels)() as Array<{ name?: string; url?: string; tvg?: { id?: string; name?: string } }>;
        const active = this.playlistContext.activePlaylist() as unknown as { items?: unknown[]; playlist?: { items?: unknown[] } } | null;
        const fallback = active?.items ?? active?.playlist?.items;
        const channels = (loaded.length > 0 ? loaded : Array.isArray(fallback) ? fallback : [])
            .filter((channel): channel is { name?: string; url: string; tvg?: { id?: string; name?: string } } => typeof (channel as { url?: unknown }).url === 'string' && targets.includes((channel as { url: string }).url))
            .map((channel) => ({ channelKey: channel.tvg?.id || channel.tvg?.name || channel.name || channel.url, displayName: channel.name || channel.url, streamUrl: channel.url }));
        if (channels.length === 0) return;
        this.running = true;
        this.scanning.set(true);
        try {
            await scanOverlayTitles({
                channels,
                profile: profileOverride ?? this.settings.overlayTitleProfile?.(),
                epgHours: epgHoursOverride ?? this.settings.overlayTitleEpgHours?.() ?? 24,
            });
        } finally {
            this.running = false;
            this.scanning.set(false);
        }
    }

    private stop(): void {
        if (this.timer !== undefined) window.clearInterval(this.timer);
        this.timer = undefined;
    }
}
