import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectChannels } from '@iptvnator/m3u-state';
import { ChannelScanPlayback, LazySnackBar, PlaylistsService, SettingsStore, type ChannelTitleScanner } from '@iptvnator/services';
import { firstValueFrom } from 'rxjs';
import {
    type Channel,
    type OverlayTitleScanChannel,
    resolveChannelEpgLookupKey,
    normalizeOverlayTitleScanInterval,
    shouldRunOverlayTitleScanOnStartup,
} from '@iptvnator/shared/interfaces';

@Injectable({ providedIn: 'root' })
export class OverlayTitleScanSchedulerService implements ChannelTitleScanner {
    private readonly playback = inject(ChannelScanPlayback);
    private readonly snackBar = inject(LazySnackBar);
    private readonly store = inject(Store);
    private readonly settings = inject(SettingsStore);
    private readonly playlistsService = inject(PlaylistsService, { optional: true });
    private readonly destroyRef = inject(DestroyRef);
    private timer: number | undefined;
    private deferred?: number;
    private running = false;
    private startupRun = false;
    private initializing = false;
    private readonly persistedChannels = signal<readonly { name?: string; url?: string; tvg?: { id?: string; name?: string } }[]>([]);
    readonly scanning = signal(false);
    readonly scanLog = signal<readonly string[]>([]);

    start(): void {
        if (!window.electron?.scanOverlayTitles || this.timer !== undefined || this.initializing) return;
        this.initializing = true;
        void Promise.all([this.settings.loadSettings().catch(() => undefined), this.loadChannels()]).then(() => {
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

    private async loadChannels(): Promise<void> {
        const playlistsService = this.playlistsService;
        if (!playlistsService) return;
        try {
            const metas = await firstValueFrom(playlistsService.getAllPlaylists());
            const playlists = await Promise.all(
                metas.map((meta) => firstValueFrom(playlistsService.getPlaylist(meta._id)))
            );
            const channels = playlists.reduce<Array<{ name?: string; url?: string; tvg?: { id?: string; name?: string } }>>((all, playlist) => {
                const value = playlist as unknown as { items?: unknown[]; playlist?: { items?: unknown[] } } | null;
                const items = value?.items ?? value?.playlist?.items;
                if (Array.isArray(items)) all.push(...items as Array<{ name?: string; url?: string; tvg?: { id?: string; name?: string } }>);
                return all;
            }, []);
            this.persistedChannels.set(channels);
        } catch {
            // The active NgRx projection remains the fallback.
        }
    }

    private schedule(): void {
        if (shouldRunOverlayTitleScanOnStartup(this.settings.overlayTitleScanOnStartup?.()) && !this.startupRun) {
            this.startupRun = true;
            window.setTimeout(() => void this.scanNow(), 5_000);
        }
        const minutes = normalizeOverlayTitleScanInterval(this.settings.overlayTitleScanIntervalMinutes?.());
        this.timer = window.setInterval(() => void this.scanNow(), minutes * 60_000);
    }

    async scanNow(profileOverride?: unknown, epgHoursOverride?: number, manual = false): Promise<void> {
        const scanOverlayTitles = window.electron?.scanOverlayTitles;
        if (!scanOverlayTitles || this.running || (!manual && this.settings.overlayTitleScanEnabled?.() !== true)) return;
        const targets = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const loaded = this.store.selectSignal(selectChannels)() as Array<{ name?: string; url?: string; tvg?: { id?: string; name?: string } }>;
        const persisted = this.persistedChannels();
        const candidates = [...loaded, ...persisted];
        const channels = candidates
            .filter((channel): channel is { name?: string; url: string; tvg?: { id?: string; name?: string } } => typeof (channel as { url?: unknown }).url === 'string' && targets.includes((channel as { url: string }).url))
            .filter((channel, index, all) => all.findIndex((other) => other.url === channel.url) === index)
            .map((channel) => ({ channelKey: channel.tvg?.id || channel.tvg?.name || channel.name || channel.url, displayName: channel.name || channel.url, streamUrl: channel.url }));
        if (channels.length === 0) {
            if (manual) this.scanLog.set([`[${new Date().toLocaleTimeString()}] No enabled capture channels are available`]);
            return;
        }
        const result = await this.runScan(channels, profileOverride, epgHoursOverride);
        if (result?.testing) {
            const message = manual ? 'Wait for channel testing to finish.' :
                'Channel testing in progress. Automatic scan will retry in 30 seconds.';
            this.scanLog.update(log => [...log, message]);
            if (manual) void this.snackBar.open(message, undefined, { duration: 4000 });
        }
        if (result?.limited) {
            const message = manual ? 'Stream limit reached. Stop playback and try again.' :
                'Waiting for a free stream. Automatic scan will retry in 30 seconds.';
            this.scanLog.update(log => [...log, message]);
            if (manual) void this.snackBar.open(message, undefined, { duration: 4000 });
        }
        if (!manual && (result?.limited || result?.busy) && !this.destroyRef.destroyed) {
            window.clearTimeout(this.deferred);
            this.deferred = window.setTimeout(() => void this.scanNow(), 30_000);
        } else if (!result?.limited && !result?.busy) {
            window.clearTimeout(this.deferred);
        }
    }

    /** One manual scan, independent of the automatic schedule and saved targets. */
    async scanChannel(channel: Channel): Promise<void> {
        const streamUrl = channel.url?.trim();
        const channelKey = resolveChannelEpgLookupKey(channel);
        if (!streamUrl || !channelKey || !window.electron?.scanOverlayTitles) return;
        const notify = (message: string) => {
            void this.snackBar.open(message, undefined, { duration: 4000 });
        };
        if (this.running) return notify('A title scan is already running.');
        const displayName = channel.name?.trim() || channelKey;
        const interrupted = this.playback.interrupt();
        notify('Scanning ' + displayName + '…');
        try {
            const result = await this.runScan([{
                channelKey, displayName, streamUrl,
                userAgent: channel.http?.['user-agent'],
                referer: channel.http?.referrer,
                origin: channel.http?.origin,
            }], undefined, undefined, interrupted?.sessionId);
            if (result?.testing) return notify('Wait for channel testing to finish.');
            if (result?.busy) return notify('A title scan is already running.');
            if (result?.limited) return notify('Stream limit reached. Stop playback and try again.');
            if (result?.cancelled) return notify('Title scan cancelled.');
            notify(result?.detected
                ? 'EPG updated for ' + displayName + '.'
                : 'No title detected for ' + displayName + '.');
        } catch {
            notify('Title scan failed for ' + displayName + '.');
        } finally {
            interrupted?.resume();
        }
    }

    private async runScan(
        channels: readonly OverlayTitleScanChannel[],
        profileOverride?: unknown,
        epgHoursOverride?: number,
        interruptedSessionId?: string
    ) {
        const scanOverlayTitles = window.electron?.scanOverlayTitles;
        if (!scanOverlayTitles || this.running) return { busy: true, testing: false };
        this.running = true;
        this.scanning.set(true);
        this.scanLog.set([]);
        try {
            return await scanOverlayTitles({
                channels,
                ...(interruptedSessionId ? { interruptedSessionId } : {}),
                maxStreams: this.settings.overlayTitleMaxStreams?.() ?? 1,
                profile: profileOverride ?? this.settings.overlayTitleProfile?.(),
                epgHours: epgHoursOverride ?? this.settings.overlayTitleEpgHours?.() ?? 24,
            }) as { testing?: boolean; limited?: boolean; busy?: boolean; cancelled?: boolean; detected?: number };
        } finally {
            this.running = false;
            this.scanning.set(false);
        }
    }

    private stop(): void {
        window.clearTimeout(this.deferred);
        if (this.timer !== undefined) window.clearInterval(this.timer);
        this.timer = undefined;
    }
}
