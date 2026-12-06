import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

const FNV_1A_OFFSET_BASIS = 0x811c9dc5;
const FNV_1A_PRIME = 0x01000193;

/**
 * A 32-bit FNV-1a fingerprint of a stream URL.
 *
 * A stream URL carries the provider host and its credentials, so only the
 * fingerprint is ever stored or matched: a subtitle record never has to hold,
 * log or back up where a stream points.
 */
export function streamUrlFingerprint(streamUrl: string): string {
    let hash = FNV_1A_OFFSET_BASIS;
    for (let index = 0; index < streamUrl.length; index += 1) {
        hash ^= streamUrl.charCodeAt(index);
        hash = Math.imul(hash, FNV_1A_PRIME);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

/** First preference: a catalog entry, which survives URL refreshes. */
function catalogStreamPart(playback: ResolvedPortalPlayback): string | null {
    const identity = playback.catalogIdentity;
    if (!identity) return null;

    const id = String(identity.id).trim();
    if (!id) return null;

    return `${identity.playlistId}|catalog|${identity.type}|${id}`;
}

/** Second preference: Xtream VOD and episode coordinates. */
function contentStreamPart(playback: ResolvedPortalPlayback): string | null {
    const info = playback.contentInfo;
    if (!info) return null;

    if (info.contentType === 'vod') {
        return `${info.playlistId}|vod|${info.contentXtreamId}`;
    }

    const series = info.seriesXtreamId;
    if (series == null) {
        // An episode the provider reports without its series grouping is still
        // addressable by its own media id; the colon form below never collides.
        return `${info.playlistId}|episode|${info.contentXtreamId}`;
    }

    return `${info.playlistId}|episode|${series}:${info.seasonNumber ?? ''}:${
        info.episodeNumber ?? ''
    }`;
}

/**
 * Portal-independent subtitle identity for a resolved stream.
 *
 * Every key starts with the playlist scope, so deleting a playlist drops its
 * records. Identity is taken in order of preference: a catalog entry, then
 * Xtream VOD/episode coordinates, then a fingerprint of the stream URL.
 *
 * `playlistId` scopes a stream whose playback carries no identity at all — the
 * unified catch-up and live-selection surfaces strip `catalogIdentity`, so only
 * the caller still knows the source. It never overrides either identity above,
 * and an unscoped fingerprint is keyed to the empty scope, which the playlist
 * foreign key rejects if it is ever persisted.
 */
export function streamSubtitleKey(
    playback: ResolvedPortalPlayback,
    playlistId?: string
): string {
    const identified =
        catalogStreamPart(playback) ?? contentStreamPart(playback);
    if (identified) return identified;

    return `${playlistId ?? ''}|stream|${streamUrlFingerprint(
        playback.streamUrl
    )}`;
}
