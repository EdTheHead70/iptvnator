import { resolveExternalPlayerHttpHeaders } from '@iptvnator/m3u-state';
import { sourceProfileStorageKey } from '@iptvnator/services';
import { Injectable, signal } from '@angular/core';
import type {
    Channel,
    StreamTestingSettings,
} from '@iptvnator/shared/interfaces';

interface RecordState {
    failures: number;
    hidden: boolean;
    manual?: boolean;
}
type Status = 'ok' | 'fail';

// Persist only a stable fingerprint. Stream URLs can contain credentials.
function fingerprint(value: string) {
    let a = 5381,
        b = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
        a = Math.imul(a, 33) ^ value.charCodeAt(i);
        b = Math.imul(b ^ value.charCodeAt(i), 16777619);
    }
    return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

@Injectable({ providedIn: 'root' })
export class ChannelVisibilityService {
    private readonly playlists = new Map<string, Map<string, RecordState>>();
    private readonly revision = signal(0);
    private readonly revealed = signal<string | null>(null);
    private readonly keys = new WeakMap<
        Channel,
        { url: string; key: string }
    >();

    showing(id: string | null) {
        return !!id && this.revealed() === id;
    }

    toggle(id: string | null) {
        this.revealed.set(this.showing(id) ? null : id);
    }

    // Playlist defaults are shared by the entire playlist. Include each
    // channel's overrides so a broken variant cannot hide a working copy.
    key(channel: Channel) {
        const url = channel.url.trim();
        const cached = this.keys.get(channel);
        if (cached?.url === url) return cached.key;
        const headers = resolveExternalPlayerHttpHeaders(channel);
        const key = fingerprint(
            Object.values(headers).some(Boolean)
                ? JSON.stringify([url, headers])
                : url
        );
        this.keys.set(channel, { url, key });
        return key;
    }

    private storageKey(id: string) {
        return sourceProfileStorageKey(
            'm3u-probe-visibility:' + fingerprint(id)
        );
    }

    clearPlaylist(id: string) {
        const key = this.storageKey(id);
        localStorage.removeItem(key);
        this.playlists.delete(key);
        if (this.showing(id)) this.revealed.set(null);
        this.revision.update((v) => v + 1);
    }

    private state(id: string) {
        this.revision();
        const stored = this.playlists.get(this.storageKey(id));
        if (stored) return stored;
        const entries = new Map<string, RecordState>();
        try {
            const values = JSON.parse(
                localStorage.getItem(this.storageKey(id)) ?? '[]'
            );
            for (const [key, value] of values) {
                if (
                    typeof key === 'string' &&
                    Number.isInteger(value?.failures) &&
                    value.failures >= 0 &&
                    typeof value.hidden === 'boolean'
                ) {
                    entries.set(key, value);
                }
            }
        } catch {
            /* Private mode and malformed storage fall back to in-memory state. */
        }
        this.playlists.set(this.storageKey(id), entries);
        return entries;
    }

    private save(id: string, entries: Map<string, RecordState>) {
        this.revision.update((v) => v + 1);
        try {
            if (entries.size)
                localStorage.setItem(
                    this.storageKey(id),
                    JSON.stringify([...entries])
                );
            else localStorage.removeItem(this.storageKey(id));
        } catch {
            /* Keep this session usable when storage is unavailable. */
        }
    }

    hidden(id: string | null, channel: Channel | null) {
        if (!id || !channel?.url) return false;
        const entries = this.state(id);
        return (
            entries.size > 0 && entries.get(this.key(channel))?.hidden === true
        );
    }

    visible(id: string | null, channels: Channel[]) {
        if (!id || !this.state(id).size || this.showing(id)) return channels;
        return channels.filter((ch) => !this.hidden(id, ch));
    }

    count(id: string | null, channels: Channel[]) {
        if (!id || !this.state(id).size) return 0;
        return channels.reduce((n, ch) => n + Number(this.hidden(id, ch)), 0);
    }

    hide(id: string | null, channel: Channel | null) {
        if (!id || !channel?.url) return;
        const entries = this.state(id);
        entries.set(this.key(channel), {
            failures: 0,
            hidden: true,
            manual: true,
        });
        this.save(id, entries);
    }

    unhide(id: string | null, channel: Channel | null) {
        if (!id || !channel?.url) return;
        const entries = this.state(id);
        if (entries.delete(this.key(channel))) this.save(id, entries);
    }

    hideFailedNow(id: string, channels: Channel[]) {
        const entries = this.state(id);
        let changed = false;
        for (const channel of channels) {
            if (!channel.url) continue;
            const key = this.key(channel);
            const old = entries.get(key);
            if (old?.hidden) continue;
            // Keep these eligible for automatic recovery on a successful retest.
            entries.set(key, { failures: old?.failures ?? 1, hidden: true });
            changed = true;
        }
        if (changed) this.save(id, entries);
    }

    // Apply one batch per dialog, even if a group repeats the same stream.
    apply(
        id: string,
        results: Map<Channel, Status>,
        settings: StreamTestingSettings
    ) {
        const entries = this.state(id);
        const outcomes = new Map<string, Status>();
        for (const [channel, status] of results) {
            if (!channel.url) continue;
            const key = this.key(channel);
            if (outcomes.get(key) !== 'ok') outcomes.set(key, status);
        }
        let changed = false;
        for (const [key, status] of outcomes) {
            const old = entries.get(key);
            if (old?.manual) continue;
            if (status === 'ok') {
                if (!old) continue;
                if (old.hidden && !settings.restoreRecovered)
                    entries.set(key, { failures: 0, hidden: true });
                else entries.delete(key);
            } else {
                if (!settings.hideFailed || old?.hidden) continue;
                const failures = (old?.failures ?? 0) + 1;
                entries.set(key, {
                    failures,
                    hidden: failures >= settings.failureThreshold,
                });
            }
            changed = true;
        }
        if (changed) this.save(id, entries);
    }
}
