import type { Channel } from '@iptvnator/shared/interfaces';
export type M3uContentType = 'live' | 'series' | 'movie';
export function getM3uContentType(channel: Pick<Channel, 'type' | 'raw'>): M3uContentType {
    const type = (channel.type ?? channel.raw?.match(/\btype=["']?([^\s"']+)/i)?.[1])?.toLowerCase();
    return type === 'series' || type === 'movie' ? type : 'live';
}
