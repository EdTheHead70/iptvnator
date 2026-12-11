import {
    Inject,
    Injectable,
    NgZone,
    OnDestroy,
} from '@angular/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService } from '../runtime-capabilities.service';
import {
    collectScanCandidateChannels,
    overlayTitleChannelKey,
} from './overlay-title-channel-collector';
import {
    CHANNELS_PROVIDER,
    PLAYLISTS_PROVIDER,
    SCAN_ENABLED_CHECK,
    SCAN_PROFILE_PROVIDER,
} from './overlay-title-tokens';

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Local wall-clock calendar day, e.g. `2026-12-11`. */
export function localDayKey(date: Date): string {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Once-per-day scheduler for the no-EPG channel scan.
 *
 * A scan fires on startup, on resume from sleep, and at the daily interval
 * while the app stays open. Each playlist is scanned at most once per
 * calendar day. Gated behind the Electron runtime and the settings opt-in;
 * the main process decides which channels still need a scan (it owns the
 * synthetic EPG data), so the renderer sends every live channel candidate.
 */
@Injectable({ providedIn: 'root' })
export class OverlayTitleScanScheduleService implements OnDestroy {
    private readonly lastScanDay = new Map<string, string>();
    private intervalId: ReturnType<typeof setInterval> | null = null;
    private readonly onVisible = () => this.tick();

    constructor(
        private readonly zone: NgZone,
        private readonly capabilities: RuntimeCapabilitiesService,
        @Inject(PLAYLISTS_PROVIDER)
        private readonly playlistsProvider: () => Promise<
            readonly { id: string; serverUrl?: string }[]
        >,
        @Inject(CHANNELS_PROVIDER)
        private readonly channelsProvider: (
            playlistId: string
        ) => Promise<readonly Channel[]>,
        @Inject(SCAN_ENABLED_CHECK)
        private readonly isEnabled: () => boolean,
        @Inject(SCAN_PROFILE_PROVIDER)
        private readonly profileProvider: () => unknown
    ) {}

    ngOnDestroy(): void {
        this.stop();
    }

    /** Runs a scan over every playlist immediately, ignoring the day gate. */
    async runNow(): Promise<void> {
        if (!this.capabilities.isElectron) {
            return;
        }
        this.lastScanDay.clear();
        await this.scanDuePlaylists(true);
    }

    start(): void {
        if (!this.capabilities.isElectron) {
            return;
        }
        this.zone.runOutsideAngular(() => {
            this.intervalId ??= setInterval(
                () => this.tick(),
                DAILY_INTERVAL_MS
            );
        });
        document.addEventListener('visibilitychange', this.onVisible);
        this.tick();
    }

    stop(): void {
        if (this.intervalId !== null) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        document.removeEventListener('visibilitychange', this.onVisible);
    }

    private tick(): void {
        void this.scanDuePlaylists();
    }

    private async scanDuePlaylists(force = false): Promise<void> {
        if (
            !this.capabilities.isElectron ||
            (!force && !this.isEnabled())
        ) {
            return;
        }
        const playlists = await this.playlistsProvider();
        const today = localDayKey(new Date());

        for (const playlist of playlists) {
            if (this.lastScanDay.get(playlist.id) === today) {
                continue;
            }
            this.lastScanDay.set(playlist.id, today);
            await this.scanPlaylist(playlist.id);
        }
    }

    private async scanPlaylist(playlistId: string): Promise<void> {
        const channels = collectScanCandidateChannels(
            await this.channelsProvider(playlistId)
        );
        if (channels.length === 0) {
            return;
        }
        await window.electron.scanOverlayTitles({
            channels: channels.map((channel) => ({
                channelKey: overlayTitleChannelKey(channel),
                displayName: channel.name,
                streamUrl: channel.url,
                userAgent: channel.http?.['user-agent'] ?? null,
                referer: channel.http?.referrer ?? null,
                origin: channel.http?.origin ?? null,
            })),
            playlistId,
            profile: this.profileProvider(),
        });
    }
}
