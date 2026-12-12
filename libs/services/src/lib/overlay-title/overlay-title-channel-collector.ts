import {
    Channel,
    resolveChannelEpgLookupKey,
} from '@iptvnator/shared/interfaces';
import { getM3uContentType } from '@iptvnator/shared/m3u-utils';

/**
 * Channels that are candidates for an on-screen title scan, computed from
 * the renderer's channel list.
 *
 * Eligible are live (non-radio, non-VOD) channels whose EPG lookup key is
 * non-empty and whose id is not in `excludeKeys`. When `allowedGroups` is a
 * non-empty set, only channels in one of those groups qualify. Whether a
 * channel actually still needs a scan (no synthetic program yet) is decided
 * by the main process, which owns the synthetic EPG data.
 */
export function collectScanCandidateChannels(
    channels: readonly Channel[],
    excludeKeys: ReadonlySet<string> = new Set(),
    allowedGroups?: ReadonlySet<string>
): Channel[] {
    return channels.filter((channel) => {
        if (`${channel.radio}` === 'true') {
            return false;
        }
        // Movies and series entries have no on-screen title band; scanning
        // them would open thousands of VOD streams for nothing.
        if (getM3uContentType(channel) !== 'live') {
            return false;
        }
        if (
            allowedGroups &&
            allowedGroups.size > 0 &&
            !allowedGroups.has(channel.group?.title?.trim() ?? '')
        ) {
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
