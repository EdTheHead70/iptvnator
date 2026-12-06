/**
 * Per-stream subtitle preference.
 *
 * Captions belong to a stream, not to the app: an untouched stream starts with
 * subtitles off. Only on/off and the preferred track language are stored, never
 * a numeric track id, because `sid`, hls.js indices and Video.js text tracks
 * renumber per source. `streamKey` is the portal-independent identity built by
 * `streamSubtitleKey` from a resolved playback.
 */
export interface StreamSubtitlePreference {
    /** Playlist entry the stream belongs to; deleting it deletes the row. */
    playlistId: string;
    /** Portal-independent stream identity, unique per playlist. */
    streamKey: string;
    /** Captions are on for this stream. */
    enabled: boolean;
    /** BCP-47-ish track language, null = engine default. */
    language: string | null;
    /** Last write time, so a stale snapshot can be ordered by the caller. */
    updatedAt: string;
}
