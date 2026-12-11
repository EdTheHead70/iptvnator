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
