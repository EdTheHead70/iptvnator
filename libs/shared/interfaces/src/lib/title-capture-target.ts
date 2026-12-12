import type { FavoriteReference } from './favorites-sync/favorites-sync.contract';

/** A durable selection; never a stream URL, command, credential or session token. */
export interface TitleCaptureTarget {
    playlistId: string;
    name: string;
    reference:
        | Extract<FavoriteReference, { provider: 'm3u' }>
        | {
              provider: 'xtream' | 'stalker';
              kind: 'live';
              id: string;
          };
}

export function titleCaptureTargetKey(target: TitleCaptureTarget): string {
    const ref = target.reference;
    return JSON.stringify([
        target.playlistId,
        ref.provider,
        ref.provider === 'm3u' ? ref.urlHash : ref.id,
    ]);
}

export interface TitleCaptureMenuChannel {
    id?: string | number;
    xtream_id?: number;
    name?: string;
    o_name?: string;
    title?: string;
    url?: string;
    radio?: string;
}
