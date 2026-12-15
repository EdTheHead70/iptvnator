import { Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectChannels } from '@iptvnator/m3u-state';
import { SettingsStore } from '@iptvnator/services';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';

@Injectable()
export class SettingsCaptureFacade {
    private readonly store = inject(Store);
    private readonly channels = this.store.selectSignal(selectChannels);
    private readonly settings = inject(SettingsStore);
    private readonly playlistContext = inject(PlaylistContextFacade);
    readonly availableChannels = () => {
        const enabled = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const loaded = this.channels() as Array<{ name?: string; url?: string }>;
        const active = this.playlistContext.activePlaylist() as unknown as { items?: unknown[]; playlist?: { items?: unknown[] } } | null;
        const playlistItems = active?.items ?? active?.playlist?.items;
        const channels = loaded.length > 0 ? loaded : Array.isArray(playlistItems) ? playlistItems as Array<{ name?: string; url?: string }> : [];
        return channels.filter((channel) => channel.url && enabled.includes(channel.url));
    };
    readonly selectedChannelUrl = signal<string | null>(null);
    readonly previewUrl = signal<string | null>(null);
    readonly captureError = signal<string | null>(null);
    readonly readResult = signal<string | null>(null);
    readonly readError = signal<string | null>(null);

    async grab(profile: unknown): Promise<void> {
        const list = this.channels() as Array<{ name?: string; url?: string }>;
        const channel = list.find((item) => item.url === this.selectedChannelUrl()) ?? list.find((item) => item.url);
        const capture = window.electron?.captureOverlayTitleFrame;
        if (!channel?.url || !capture) return;
        this.captureError.set(null);
        try {
        const result = await capture({ channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile, mode: 'full' });
        const frame = Array.isArray(result) ? result[0] : null;
        if (!frame || typeof frame !== 'object') return;
        const value = frame as { data: Uint8ClampedArray; width: number; height: number };
        const canvas = document.createElement('canvas'); canvas.width = value.width; canvas.height = value.height;
        const context = canvas.getContext('2d'); if (!context) return;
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
        const list = this.channels() as Array<{ name?: string; url?: string }>;
        const channel = list.find((item) => item.url === this.selectedChannelUrl()) ?? list.find((item) => item.url);
        const read = window.electron?.testReadOverlayTitle;
        if (!channel?.url || !read) return;
        this.readError.set(null);
        this.readResult.set(null);
        try {
            const result = await read({ channel: { channelKey: channel.name ?? channel.url, displayName: channel.name ?? channel.url, streamUrl: channel.url }, profile });
            this.readResult.set(typeof result === 'object' && result ? String((result as { title?: unknown }).title ?? '') : '');
        } catch (error) {
            this.readError.set(error instanceof Error ? error.message : 'Test read failed');
        }
    }

    selectChannel(url: string): void { this.selectedChannelUrl.set(url || null); }
}
