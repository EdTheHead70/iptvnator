import type { ElectronBridgeEpgGuideWindow } from '@iptvnator/shared/interfaces';
import { uniqueTrimmedStrings } from './epg-guide-window.util';

/** Manual assignments can point outside the playlist's own XMLTV sources.
 * Keep the two result sets separate even if a raw key equals a mapped ID. */
export function guideBatches(
    args: ElectronBridgeEpgGuideWindow,
    requested: string[],
    mapping: Map<string, string>,
    cap: number
) {
    const resolve = (key: string) => mapping.get(key) ?? key;
    const targets = requested.map(resolve);
    if (!args.sourceUrls?.length || !mapping.size) {
        return [{ keys: requested, window: { ...args, channelIds: targets } }];
    }
    const allowed = new Set(uniqueTrimmedStrings(targets, cap));
    const manual: string[] = [];
    const automatic: string[] = [];
    for (const key of requested) {
        const target = resolve(key);
        if (typeof target !== 'string' || !allowed.has(target.trim())) continue;
        (mapping.has(key) ? manual : automatic).push(key);
    }
    return [
        { keys: automatic, window: { ...args, channelIds: automatic } },
        {
            keys: manual,
            window: {
                ...args,
                channelIds: manual.map(resolve),
                sourceUrls: [],
            },
        },
    ].filter((batch) => batch.keys.length);
}
