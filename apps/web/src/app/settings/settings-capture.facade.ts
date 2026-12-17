import { Injectable, computed, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectChannels } from '@iptvnator/m3u-state';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class SettingsCaptureFacade {
    private readonly store = inject(Store);
    private readonly channels = this.store.selectSignal(selectChannels);
    private readonly settings = inject(SettingsStore);
    private readonly playlistsService = inject(PlaylistsService, { optional: true });
    private readonly persistedChannels = signal<readonly { name?: string; url?: string }[]>([]);
    readonly availableChannels = computed(() => {
        const enabled = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const loaded = this.channels() as Array<{ name?: string; url?: string }>;
        const persisted = this.persistedChannels();
        const channels = [...loaded, ...persisted];
        const unique = new Map<string, { name?: string; url?: string }>();
        for (const channel of channels) {
            if (channel.url && enabled.includes(channel.url)) {
                unique.set(channel.url, channel);
            }
        }
        return [...unique.values()];
    });
    private readonly requestedUrl = signal<string | null>(null);
    private readonly selectedChannel = computed(() => {
        const url = this.requestedUrl();
        return url ? this.availableChannels().find(channel => channel.url === url) : undefined;
    });
    readonly selectedChannelUrl = computed(() => this.selectedChannel()?.url ?? null);
    readonly previewUrl = signal<string | null>(null);
    readonly captureError = signal<string | null>(null);
    readonly readResult = signal<string | null>(null);
    readonly readError = signal<string | null>(null);
    readonly reading = signal(false);
    private requestId = 0;

    private isCurrent(id: number, url: string): boolean {
        return id === this.requestId && url === this.selectedChannelUrl();
    }

    /** Load playlist items directly so Settings does not depend on a group
     * having been opened in the channel-list view first. */
    async loadChannels(): Promise<void> {
        const playlistsService = this.playlistsService;
        if (!playlistsService) return;
        try {
            const metas = await firstValueFrom(playlistsService.getAllPlaylists());
            const playlists = await Promise.all(
                metas.map((meta) => firstValueFrom(playlistsService.getPlaylist(meta._id)))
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
        const channel = this.selectedChannel();
        const capture = window.electron?.captureOverlayTitleFrame;
        if (!channel?.url || !capture) return;
        const id = ++this.requestId;
        this.reading.set(false);
        this.captureError.set(null);
        this.previewUrl.set(null);
        try {
            const result = await capture({ maxStreams: this.settings.overlayTitleMaxStreams?.() ?? 1, channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile, mode: 'full' });
            if (!this.isCurrent(id, channel.url)) return;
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
            if (!this.isCurrent(id, channel.url)) return;
            this.captureError.set(error instanceof Error ? error.message : 'Capture failed');
        }
    }

    async testRead(profile: unknown): Promise<void> {
        if (this.reading()) return;
        if (!this.previewUrl()) return;
        const channel = this.selectedChannel();
        const read = window.electron?.testReadOverlayTitle;
        if (!channel?.url || !read) return;
        this.readError.set(null);
        this.readResult.set(null);
        const id = ++this.requestId;
        this.reading.set(true);
        try {
            const result = await read({ maxStreams: this.settings.overlayTitleMaxStreams?.() ?? 1, channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile });
            if (!this.isCurrent(id, channel.url)) return;
            this.readResult.set(typeof result === 'object' && result ? String((result as { title?: unknown }).title ?? '') : '');
        } catch (error) {
            if (!this.isCurrent(id, channel.url)) return;
            this.readError.set(error instanceof Error ? error.message : 'Test read failed');
        } finally {
            if (id === this.requestId) this.reading.set(false);
        }
    }

    selectChannel(url: string): void {
        this.requestId++;
        this.reading.set(false);
        this.requestedUrl.set(url || null);
        this.captureError.set(null);
        // A frame belongs to the channel that produced it. Require a fresh
        // capture after switching channels so Test read cannot use stale data.
        this.previewUrl.set(null);
        this.readResult.set(null);
        this.readError.set(null);
    }
}
