import { Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectChannels } from '@iptvnator/m3u-state';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class SettingsCaptureFacade {
    private readonly store = inject(Store);
    private readonly channels = this.store.selectSignal(selectChannels);
    private readonly settings = inject(SettingsStore);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly playlistContext = inject(PlaylistContextFacade, {
        optional: true,
    });
    private readonly persistedChannels = signal<readonly { name?: string; url?: string }[]>([]);
    readonly availableChannels = () => {
        const enabled = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const loaded = this.channels() as Array<{ name?: string; url?: string }>;
        const active = this.playlistContext?.activePlaylist() as unknown as { items?: unknown[]; playlist?: { items?: unknown[] } } | null;
        const playlistItems = active?.items ?? active?.playlist?.items;
        const persisted = this.persistedChannels();
        const activeItems = Array.isArray(playlistItems)
            ? playlistItems as Array<{ name?: string; url?: string }>
            : [];
        const channels = [...loaded, ...persisted, ...activeItems];
        const unique = new Map<string, { name?: string; url?: string }>();
        for (const channel of channels) {
            if (channel.url && enabled.includes(channel.url)) {
                unique.set(channel.url, channel);
            }
        }
        return [...unique.values()];
    };
    readonly selectedChannelUrl = signal<string | null>(null);
    readonly previewUrl = signal<string | null>(null);
    readonly captureError = signal<string | null>(null);
    readonly readResult = signal<string | null>(null);
    readonly readError = signal<string | null>(null);
    readonly reading = signal(false);

    /** Load playlist items directly so Settings does not depend on a group
     * having been opened in the channel-list view first. */
    async loadChannels(): Promise<void> {
        try {
            const metas = await firstValueFrom(this.playlistsService.getAllPlaylists());
            const playlists = await Promise.all(
                metas.map((meta) => firstValueFrom(this.playlistsService.getPlaylist(meta._id)))
            );
            const channels = playlists.reduce<Array<{ name?: string; url?: string }>>((all, playlist) => {
                const value = playlist as unknown as { items?: unknown[]; playlist?: { items?: unknown[] } } | null;
                const items = value?.items ?? value?.playlist?.items;
                if (Array.isArray(items)) all.push(...items as Array<{ name?: string; url?: string }>);
                return all;
            }, []);
            this.persistedChannels.set(channels);
        } catch {
            // The NgRx channel projection remains the fallback when a source
            // is unavailable or the runtime does not expose full playlists.
        }
    }

    async grab(profile: unknown): Promise<void> {
        const list = this.availableChannels() as Array<{ name?: string; url?: string }>;
        const channel = list.find((item) => item.url === this.selectedChannelUrl()) ?? list.find((item) => item.url);
        const capture = window.electron?.captureOverlayTitleFrame;
        if (!channel?.url || !capture) return;
        this.captureError.set(null);
        this.previewUrl.set(null);
        try {
        const result = await capture({ channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile, mode: 'full' });
        const frame = Array.isArray(result) ? result[0] : null;
        if (!frame || typeof frame !== 'object') {
            this.captureError.set('No frame was returned');
            return;
        }
        const value = frame as { data: Uint8ClampedArray; width: number; height: number };
        const canvas = document.createElement('canvas'); canvas.width = value.width; canvas.height = value.height;
        const context = canvas.getContext('2d');
        if (!context) {
            this.captureError.set('Unable to prepare the frame preview');
            return;
        }
        const rgba = new Uint8ClampedArray(value.width * value.height * 4);
        const rgbaInput = value.data.length >= value.width * value.height * 4;
        for (let index = 0; index < value.width * value.height; index++) { const pixel = value.data[rgbaInput ? index * 4 : index]; rgba[index * 4] = pixel; rgba[index * 4 + 1] = pixel; rgba[index * 4 + 2] = pixel; rgba[index * 4 + 3] = 255; }
        context.putImageData(new ImageData(rgba, value.width, value.height), 0, 0);
        this.previewUrl.set(canvas.toDataURL('image/png'));
        } catch (error) {
            this.captureError.set(error instanceof Error ? error.message : 'Capture failed');
        }
    }

    async testRead(profile: unknown): Promise<void> {
        if (this.reading()) return;
        if (!this.previewUrl()) return;
        const list = this.availableChannels() as Array<{ name?: string; url?: string }>;
        const channel = list.find((item) => item.url === this.selectedChannelUrl()) ?? list.find((item) => item.url);
        const read = window.electron?.testReadOverlayTitle;
        if (!channel?.url || !read) return;
        this.readError.set(null);
        this.readResult.set(null);
        this.reading.set(true);
        try {
            const result = await read({ channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile });
            this.readResult.set(typeof result === 'object' && result ? String((result as { title?: unknown }).title ?? '') : '');
        } catch (error) {
            this.readError.set(error instanceof Error ? error.message : 'Test read failed');
        } finally {
            this.reading.set(false);
        }
    }

    selectChannel(url: string): void {
        this.selectedChannelUrl.set(url || null);
        // A frame belongs to the channel that produced it. Require a fresh
        // capture after switching channels so Test read cannot use stale data.
        this.previewUrl.set(null);
        this.readResult.set(null);
        this.readError.set(null);
    }
}
