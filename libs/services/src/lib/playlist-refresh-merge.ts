import {
    dbConfig,
    type Channel,
    resolveChannelEpgLookupKey,
    PlaylistUpdateState,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { applySourceDefinition } from '@iptvnator/shared/interfaces/source-definition';
import {
    resolvePlaylistEpgSourceState,
    playlistRefreshMatchesSource,
    retainPlaylistRefreshSource,
} from '@iptvnator/shared/m3u-utils';
import { mutateIndexedDbPlaylist } from './source-sync/indexeddb-playlist-mutation';
import { inheritSourceRowSnapshot } from './source-sync/source-row-snapshot-context';

/** Preserve only identities from the same escaped source entry. */
function retainQuotedMappings(
    current: Playlist | undefined,
    updated: Playlist
) {
    const previous: Channel[] | undefined = current?.playlist?.items;
    const items: Channel[] | undefined = updated.playlist?.items;
    if (!Array.isArray(previous) || !Array.isArray(items)) return updated;
    const prior = new Map<string, string>();
    for (const item of previous) {
        if (!item?.raw?.includes(String.raw`\"`) || item.tvg?.id?.trim())
            continue;
        const key = resolveChannelEpgLookupKey(item);
        if (key) prior.set(item.raw, key);
    }
    if (!prior.size) return updated;
    return {
        ...updated,
        playlist: {
            ...updated.playlist,
            items: items.map((item) => {
                const key = item?.raw && prior.get(item.raw);
                return key &&
                    !item.tvg?.id?.trim() &&
                    key !== resolveChannelEpgLookupKey(item)
                    ? { ...item, legacyEpgKey: key }
                    : item;
            }),
        },
    };
}

/** Refresh owns parsed content; the current row owns connection and device activity. */
export function mergeRefreshedPlaylist(
    currentPlaylist: Playlist | undefined,
    updatedPlaylist: Playlist,
    playlistId: string
): Playlist {
    if (
        currentPlaylist &&
        !playlistRefreshMatchesSource(currentPlaylist, updatedPlaylist)
    )
        return currentPlaylist;
    const autoImportEpg = currentPlaylist
        ? currentPlaylist.autoImportEpg
        : updatedPlaylist.autoImportEpg;
    const epgSourceState = resolvePlaylistEpgSourceState({
        autoImportEpg,
        detectedEpgUrls:
            updatedPlaylist.detectedEpgUrls ?? currentPlaylist?.detectedEpgUrls,
        enabledEpgUrls: updatedPlaylist.epgUrls ?? currentPlaylist?.epgUrls,
        manualEpgUrls:
            updatedPlaylist.manualEpgUrls ?? currentPlaylist?.manualEpgUrls,
        disabledEpgUrls:
            updatedPlaylist.disabledEpgUrls ?? currentPlaylist?.disabledEpgUrls,
    });

    const merged = {
        ...currentPlaylist,
        ...retainQuotedMappings(currentPlaylist, updatedPlaylist),
        ...retainPlaylistRefreshSource(currentPlaylist),
        _id: playlistId,
        count:
            updatedPlaylist.playlist?.items?.length ??
            currentPlaylist?.count ??
            updatedPlaylist.count,
        updateDate: Date.now(),
        updateState: PlaylistUpdateState.UPDATED,
        ...(currentPlaylist
            ? {
                  favorites: currentPlaylist.favorites,
                  recentlyViewed: currentPlaylist.recentlyViewed,
                  position: currentPlaylist.position,
              }
            : {}),
        ...(autoImportEpg !== undefined ? { autoImportEpg } : {}),
        epgUrls: epgSourceState.epgUrls,
        detectedEpgUrls: epgSourceState.detectedEpgUrls,
        manualEpgUrls: epgSourceState.manualEpgUrls,
        disabledEpgUrls: epgSourceState.disabledEpgUrls,
        autoRefresh:
            currentPlaylist?.autoRefresh ?? updatedPlaylist.autoRefresh,
    };
    const accepted = currentPlaylist?.sourceSyncBase
        ? applySourceDefinition(currentPlaylist.sourceSyncBase, {
              ...merged,
              sourceSyncBase: currentPlaylist.sourceSyncBase,
              sourceSyncRevision: currentPlaylist.sourceSyncRevision,
          })
        : merged;
    return inheritSourceRowSnapshot(currentPlaylist, accepted);
}

/** A standalone refresh resolves only after the IndexedDB commit. */
export function persistIndexedDbPlaylistRefresh(
    playlistId: string,
    updatedPlaylist: Playlist
): Promise<Playlist> {
    return mutateIndexedDbPlaylist(dbConfig.name, playlistId, (current) => {
        if (!current) throw new Error('Playlist no longer exists');
        return mergeRefreshedPlaylist(current, updatedPlaylist, playlistId);
    });
}
