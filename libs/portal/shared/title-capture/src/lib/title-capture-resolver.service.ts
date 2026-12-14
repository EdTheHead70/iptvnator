import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DatabaseService } from '../../../../../services/src/lib/database-electron.service';
import { PlaylistsService } from '../../../../../services/src/lib/playlists.service';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    buildStalkerEpgMappingKey,
    buildXtreamEpgMappingKey,
    resolveChannelEpgLookupKey,
    type Channel,
    type Playlist,
    type TitleCaptureTarget,
    type OverlayTitleScanChannel,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { getM3uContentType } from '../../../../../../shared/m3u-utils/src/lib/m3u-content-type.util';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';

@Injectable({ providedIn: 'root' })
export class TitleCaptureResolverService {
    private readonly playlists = inject(PlaylistsService);
    private readonly streams = inject(StreamResolverService);
    private readonly database = inject(DatabaseService);

    async resolve(
        target: TitleCaptureTarget
    ): Promise<OverlayTitleScanChannel | null> {
        const playlist = (await firstValueFrom(
            this.playlists.getPlaylist(target.playlistId)
        )) as (Playlist & { playlist?: { items?: Channel[] } }) | undefined;
        if (!playlist) return null;
        const ref = target.reference;
        let playback: ResolvedPortalPlayback;
        let channelKey: string;
        let epgChannelId: string | undefined;
        if (ref.provider === 'm3u') {
            const entries: Channel[] = playlist.playlist?.items ?? [];
            // Names narrow the usual lookup; the hash remains the identity if a channel is renamed.
            const preferred = entries.filter(
                (channel) => channel.name === target.name
            );
            let channel: Channel | undefined;
            for (const candidate of [
                ...preferred,
                ...entries.filter((entry) => entry.name !== target.name),
            ]) {
                if (
                    candidate.url &&
                    (await m3uFavoriteReference(candidate.url)).urlHash ===
                        ref.urlHash
                ) {
                    channel = candidate;
                    break;
                }
            }
            if (
                !channel ||
                channel.radio === 'true' ||
                getM3uContentType(channel) !== 'live'
            )
                return null;
            channelKey = resolveChannelEpgLookupKey(channel);
            playback = {
                streamUrl: channel.url,
                title: channel.name,
                userAgent: channel.http?.['user-agent'] || playlist.userAgent,
                referer: channel.http?.referrer || playlist.referrer,
                origin: channel.http?.origin || playlist.origin,
            };
        } else {
            if (
                ref.provider === 'xtream' &&
                (!Number.isSafeInteger(Number(ref.id)) || Number(ref.id) <= 0)
            )
                return null;
            // Reject provider changes/deleted accounts instead of resolving against another source.
            if (
                ref.provider === 'xtream'
                    ? !playlist.serverUrl || !playlist.username
                    : !playlist.macAddress
            )
                return null;
            if (ref.provider === 'xtream') {
                const content = await this.database.getContentByXtreamId(Number(ref.id), target.playlistId, 'live');
                if (!content) return null;
                epgChannelId = content.epg_channel_id?.trim() || undefined;
            }
            playback = await this.streams.resolvePlayback({
                uid: JSON.stringify([target.playlistId, ref.provider, ref.id]),
                name: target.name,
                playlistName: '',
                playlistId: target.playlistId,
                contentType: 'live',
                sourceType: ref.provider,
                ...(ref.provider === 'xtream'
                    ? { xtreamId: Number(ref.id) }
                    : { stalkerId: ref.id }),
            });
            channelKey =
                ref.provider === 'xtream'
                    ? buildXtreamEpgMappingKey(target.playlistId, ref.id)
                    : buildStalkerEpgMappingKey(target.playlistId, ref.id);
        }
        if (!channelKey || !/^https?:/i.test(playback.streamUrl)) return null;
        return {
            channelKey,
            displayName: playback.title || target.name,
            epgChannelId,
            streamUrl: playback.streamUrl,
            userAgent: playback.userAgent,
            referer: playback.referer,
            origin: playback.origin,
            headers: playback.headers,
        };
    }
}
