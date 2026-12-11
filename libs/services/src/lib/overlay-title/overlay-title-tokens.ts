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
 * The persisted crop/pipeline profile for scans, or null for the default.
 * The shell binds it to the settings store so the scheduler module imports
 * no settings code; the main process validates the value before use.
 */
export const SCAN_PROFILE_PROVIDER = new InjectionToken<() => unknown>(
    'OVERLAY_TITLE_SCAN_PROFILE_PROVIDER',
    {
        providedIn: 'root',
        factory: () => () => null,
    },
);

/**
 * Whether the scan is opted in. A function, not a setting snapshot: the
 * scheduler re-checks on every tick. The shell binds it to the settings
 * store, which is already on the initial path, so the scheduler module
 * itself imports no settings code and stays splittable.
 */
export const SCAN_ENABLED_CHECK = new InjectionToken<() => boolean>(
    'OVERLAY_TITLE_SCAN_ENABLED_CHECK',
    {
        providedIn: 'root',
        factory: () => () => false,
    },
);
