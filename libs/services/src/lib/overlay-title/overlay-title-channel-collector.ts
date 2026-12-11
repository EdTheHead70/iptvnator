import type { Channel } from '@iptvnator/shared/interfaces';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';

/**
 * Channels that are candidates for an on-screen title scan, computed from
 * the renderer's channel list.
 *
 * Eligible are live (non-radio) channels whose EPG lookup key is non-empty
 * and whose id is not in `excludeKeys`. Whether a channel actually still
 * needs a scan (no synthetic program yet) is decided by the main process,
 * which owns the synthetic EPG data.
 */
export function collectScanCandidateChannels(
    channels: readonly Channel[],
    excludeKeys: ReadonlySet<string> = new Set()
): Channel[] {
    return channels.filter((channel) => {
        if (`${channel.radio}` === 'true') {
            return false;
        }
        const key = resolveChannelEpgLookupKey(channel);
        return key.length > 0 && !excludeKeys.has(key);
    });
}

/** The EPG lookup key the scanner writes for a channel. */
export function overlayTitleChannelKey(channel: Channel): string {
    return resolveChannelEpgLookupKey(channel);
}
