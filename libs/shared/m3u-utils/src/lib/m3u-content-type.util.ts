import { readExtinfFields } from './m3u-extinf.util';
import type { Channel } from '@iptvnator/shared/interfaces';

export type M3uContentType = 'live' | 'series' | 'movie';

/** Read only the standalone EXTINF attribute, not catchup-type or the title. */
export function readM3uTypeFromRaw(raw?: string): string | undefined {
    return readExtinfFields(raw)?.type;
}

/** Older saved entries retain EXTINF in raw, even before type was normalized. */
export function getM3uContentType(
    channel: Pick<Channel, 'type' | 'raw'>
): M3uContentType {
    const type = (channel.type?.trim() || readM3uTypeFromRaw(channel.raw))
        ?.trim()
        .toLowerCase();
    if (type === 'vod') return 'movie';
    return type === 'series' || type === 'movie' ? type : 'live';
}

export function m3uContentTypeForSection(
    section: string
): M3uContentType | null {
    return section === 'live' || section === 'series'
        ? section
        : section === 'vod'
          ? 'movie'
          : null;
}
