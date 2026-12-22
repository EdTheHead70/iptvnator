import { ChannelDrm } from './channel-drm.interface';

/**
 * Represents channel object
 * TODO: define channel interface in iptv-parser library
 */
export interface Channel {
    id: string;
    url: string;
    name: string;
    /** Standalone EXTINF content type; absent entries belong to Live TV. */
    type?: string;
    /** Legacy manual mapping identity retained when a quoted name is repaired. */
    legacyEpgKey?: string;
    group: {
        title: string;
    };
    tvg: {
        id: string;
        name: string;
        url: string;
        logo: string;
        rec: string;
    };
    epgParams?: string;
    timeshift?: string;
    catchup?: {
        type?: string;
    /** Legacy manual mapping identity retained when a quoted name is repaired. */
    legacyEpgKey?: string;
        source?: string;
        days?: string;
    };
    http: {
        referrer: string;
        'user-agent': string;
        origin: string;
    };
    radio: string;
    drm?: ChannelDrm;
    /** Raw M3U block of the entry as preserved by the playlist parser. */
    raw?: string;
}
