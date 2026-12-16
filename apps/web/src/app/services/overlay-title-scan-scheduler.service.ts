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
    readonly scanLog = signal<readonly string[]>([]);

    start(): void {
        if (!window.electron?.scanOverlayTitles || this.timer !== undefined || this.initializing) return;
        this.initializing = true;
        void this.settings.loadSettings().catch(() => undefined).then(() => {
            this.initializing = false;
            if (this.timer === undefined) this.schedule();
        });
        const removeProgress = window.electron.onOverlayTitleScanProgress?.((value) => {
            const progress = value as { status?: string; channel?: string; title?: string | null; detected?: boolean | number; total?: number; message?: string };
            const detail = progress.status === 'channel'
                ? `${progress.channel ?? 'Channel'}: ${progress.detected ? progress.title : 'no title detected'}`
                : progress.status === 'error'
                    ? `Scan error: ${progress.message ?? 'unknown error'}`
                    : progress.status === 'complete'
                        ? `Scan complete: ${progress.detected ?? 0} title(s) detected`
                        : progress.status === 'cancelled'
                            ? 'Scan cancelled'
                            : progress.status === 'started'
                                ? `Scan started (${progress.total ?? 0} channel(s))`
                                : null;
            if (detail) {
                const stamp = new Date().toLocaleTimeString();
                this.scanLog.update((entries) => [...entries, `[${stamp}] ${detail}`].slice(-200));
            }
        });
        this.destroyRef.onDestroy(() => removeProgress?.());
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

    async scanNow(profileOverride?: unknown, epgHoursOverride?: number, manual = false): Promise<void> {
        const scanOverlayTitles = window.electron?.scanOverlayTitles;
        if (!scanOverlayTitles || this.running || (!manual && this.settings.overlayTitleScanEnabled?.() !== true)) return;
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
        this.scanLog.set([]);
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
