/**
 * On-screen title scan contract.
 *
 * The renderer collects channels that have no EPG data (it already owns the
 * playlist context and EPG lookup keys) and asks the main process to scan
 * them: the main process opens each stream in a hidden capture window,
 * reads the burned-in title, and writes it into the synthetic EPG source.
 * Progress streams back over `OVERLAY_TITLE_SCAN_PROGRESS` on the sender's
 * webContents.
 */

export interface OverlayTitleScanChannel {
    /**
     * The renderer's EPG lookup key for the channel (`tvg.id || tvg.name ||
     * name` for M3U, the playlist-scoped portal key otherwise). Written as
     * the synthetic EPG channel id so existing lookups resolve it.
     */
    readonly channelKey: string;
    readonly displayName: string;
    /** Advertised guide identity used to protect existing XMLTV coverage. */
    readonly epgChannelId?: string;
    readonly streamUrl: string;
    /** Playback headers the owning playlist requires, when it has any. */
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
    /** Transient provider headers, including Stalker authentication; never persisted. */
    readonly headers?: Record<string, string>;
}

export interface OverlayTitleScanPayload {
    readonly channels: readonly OverlayTitleScanChannel[];
    /** Owning playlist, for portal-scoped mapping rows. */
    readonly playlistId?: string;
    /**
     * The persisted crop/pipeline profile from the configurator, when one
     * exists. Untrusted shape: the main process validates it before use.
     */
    readonly profile?: unknown;
}

export interface OverlayTitleScanProgress {
    readonly operationId: string;
    readonly scanned: number;
    readonly total: number;
    /** Channels whose title was read and stored. */
    readonly detected: number;
    /** Streams that opened but showed no stable readable title. */
    readonly unreadable: number;
    /** Streams that could not be opened at all. */
    readonly failed: number;
    /** Title just stored, when the progress tick detected one. */
    readonly currentTitle?: string | null;
    readonly done: boolean;
    readonly cancelled?: boolean;
}

/** Shared Electron bridge names; kept here so preload and main cannot drift. */
export const OVERLAY_TITLE_SCAN = 'OVERLAY_TITLE_SCAN';
export const OVERLAY_TITLE_SCAN_CANCEL = 'OVERLAY_TITLE_SCAN_CANCEL';
export const OVERLAY_TITLE_SCAN_PROGRESS = 'OVERLAY_TITLE_SCAN_PROGRESS';
export const OVERLAY_TITLE_TEST_READ = 'OVERLAY_TITLE_TEST_READ';

export interface OverlayTitleScanRequest {
    readonly interruptedSessionId?: string;
    readonly maxStreams?: number;
    readonly channels: readonly OverlayTitleScanChannel[];
    readonly operationId?: string;
    readonly profile?: unknown;
    readonly epgHours?: number;
}

/** Storage boundary for the optional synthetic EPG produced by a scan. */
export interface OverlayTitleEpgEntry {
    readonly channel: string;
    readonly title: string;
    readonly description?: string | null;
}

export interface OverlayTitleEpgSink {
    writeTitle(
        entry: OverlayTitleEpgEntry,
        now?: Date,
        hours?: number,
        signal?: AbortSignal
    ): Promise<unknown>;
}

export interface OverlayTitleRegionProfile {
    readonly xFrac: number;
    readonly yFrac: number;
    readonly wFrac: number;
    readonly hFrac: number;
    readonly minConfidence?: number;
    readonly retryCount?: number;
}

export interface OverlayTitleCaptureProfile {
    readonly minConfidence: number;
    readonly retryCount: number;
    readonly crop: OverlayTitleRegionProfile;
    readonly regions: Readonly<Record<string, OverlayTitleRegionProfile>>;
}

export function createDefaultOverlayTitleProfile(): OverlayTitleCaptureProfile {
    return {
        minConfidence: 50,
        retryCount: 2,
        crop: { xFrac: 0, yFrac: 0.08, wFrac: 0.175, hFrac: 0.2 },
        regions: {
            title: {
                xFrac: 0.22,
                yFrac: 0.08,
                wFrac: 0.55,
                hFrac: 0.12,
                minConfidence: 50,
                retryCount: 2,
            },
            date: {
                xFrac: 0.22,
                yFrac: 0.72,
                wFrac: 0.56,
                hFrac: 0.22,
                minConfidence: 70,
                retryCount: 3,
            },
            seasonEpisode: { xFrac: 0, yFrac: 0.42, wFrac: 0.4, hFrac: 0.12 },
        },
    };
}

export function normalizeOverlayTitleScanInterval(value: unknown): number {
    const minutes = Number(value ?? 60);
    return Number.isFinite(minutes) ? Math.max(5, Math.min(1440, Math.round(minutes))) : 60;
}

export function shouldRunOverlayTitleScanOnStartup(value: unknown): boolean {
    return value !== false;
}

/** Dedicated EPG source: synthetic programs never mix with XMLTV imports. */
export const SYNTHETIC_EPG_SOURCE_URL = 'synthetic://on-screen-titles';

/** Coverage horizon filled with repeated hourly entries; not detected airtimes. */
export const SYNTHETIC_PROGRAM_WINDOW_HOURS = 24;
