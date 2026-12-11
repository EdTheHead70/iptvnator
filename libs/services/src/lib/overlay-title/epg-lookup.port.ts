import { ChannelEpgMetadata } from './channel-epg-metadata';

/**
 * Read-only view of the renderer's side-car EPG map. The collector only
 * needs lookups; mutation stays with the guide's own effects.
 */
export interface EpgLookupPort {
    channelEpgMap(): Map<string, ChannelEpgMetadata>;
}
