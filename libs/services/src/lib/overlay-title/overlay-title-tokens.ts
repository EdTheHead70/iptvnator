import { InjectionToken } from '@angular/core';
import { Channel } from '@iptvnator/shared/interfaces';

/** Playlist enumeration seam, provided by the consuming shell. */
export type PlaylistsProvider = () => Promise<
    readonly { id: string; serverUrl?: string }[]
>;

/** Playlist's channels seam, provided by the consuming shell. */
export type ChannelsProvider = (
    playlistId: string
) => Promise<readonly Channel[]>;

/**
 * Defaults return empty results so the scheduler is a harmless no-op until
 * the shell overrides the tokens with real store-backed implementations.
 */
export const PLAYLISTS_PROVIDER = new InjectionToken<PlaylistsProvider>(
    'OVERLAY_TITLE_PLAYLISTS_PROVIDER',
    {
        providedIn: 'root',
        factory: () => () => Promise.resolve([]),
    },
);

export const CHANNELS_PROVIDER = new InjectionToken<ChannelsProvider>(
    'OVERLAY_TITLE_CHANNELS_PROVIDER',
    {
        providedIn: 'root',
        factory: () => () => Promise.resolve([]),
    },
);

/**
 * The scan's persisted settings, read fresh on every tick: whether the scan
 * is opted in, the validated-at-use crop profile, and the per-playlist group
 * scoping (playlist id → group titles; an empty record or missing entry
 * means "every group"). One token instead of three keeps the static footprint
 * in the shell small; the shell binds it to the settings store so the
 * scheduler module imports no settings code.
 */
export interface OverlayTitleScanSettings {
    readonly enabled: boolean;
    readonly profile: unknown;
    readonly groups: Record<string, string[]>;
}

export const SCAN_SETTINGS_PROVIDER = new InjectionToken<
    () => OverlayTitleScanSettings
>('OVERLAY_TITLE_SCAN_SETTINGS_PROVIDER', {
    providedIn: 'root',
    factory: () => () => ({ enabled: false, profile: null, groups: {} }),
});
