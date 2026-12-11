import { Injectable } from '@angular/core';
import type { Channel } from '@iptvnator/shared/interfaces';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import { ChannelEpgMetadata } from './channel-epg-metadata';
import type { EpgLookupPort } from './epg-lookup.port';

/**
 * Finds channels that have no EPG data yet, from the renderer's own state.
 *
 * M3U channels qualify when their EPG lookup key is non-empty but the EPG
 * map has no entry for it (the key exists, the data does not). Xtream
 * channels qualify when they carry no `epgChannelId` at all.
 */
@Injectable({ providedIn: 'root' })
export class OverlayTitleChannelCollector {
    constructor(private readonly epgLookups: EpgLookupPort) {}

    collectChannelsWithoutEpg(
        channels: readonly Channel[]
    ): Channel[] {
        const epgMap = this.epgLookups.channelEpgMap();
        return channels.filter((channel) =>
            this.hasNoEpg(channel, epgMap)
        );
    }

    private hasNoEpg(
        channel: Channel,
        epgMap: Map<string, ChannelEpgMetadata>
    ): boolean {
        if (this.isXtreamChannel(channel)) {
            return this.xtreamChannelHasNoEpg(channel);
        }
        return this.m3uChannelHasNoEpg(channel, epgMap);
    }

    private isXtreamChannel(channel: Channel): boolean {
        return Boolean(
            (channel as { epgChannelId?: unknown } | undefined)
                ?.epgChannelId !== undefined
        ) || Boolean((channel as { type?: string }).type === 'xtream');
    }

    private xtreamChannelHasNoEpg(channel: Channel): boolean {
        return (
            (channel as { epgChannelId?: string | null })
                .epgChannelId === null ||
            (channel as { epgChannelId?: string | null })
                .epgChannelId === undefined
        );
    }

    private m3uChannelHasNoEpg(
        channel: Channel,
        epgMap: Map<string, ChannelEpgMetadata>
    ): boolean {
        const key = resolveChannelEpgLookupKey(channel);
        return key.length > 0 && !epgMap.has(key);
    }
}
