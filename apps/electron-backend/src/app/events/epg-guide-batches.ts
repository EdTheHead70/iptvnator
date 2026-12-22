import type { ElectronBridgeEpgGuideWindow } from '@iptvnator/shared/interfaces';
import { uniqueTrimmedStrings } from './epg-guide-window.util';

/** Manual assignments can point outside the playlist's own XMLTV sources.
 * Keep the two result sets separate even if a raw key equals a mapped ID. */
export function* guideBatches(
    args: ElectronBridgeEpgGuideWindow,
    requested: string[],
    mapping: Map<string, string>,
    cap: number,
    found: (id: string) => boolean
) {
    const resolve = (key: string) => mapping.get(key) ?? key;
    const targets = requested.map(resolve);
    if (!args.sourceUrls?.length || !mapping.size) {
        yield { keys: requested, window: { ...args, channelIds: targets } };
        return;
    }
    const allowed = new Set(uniqueTrimmedStrings(targets, cap));
    const keys = requested.filter((key) => {
        const target = resolve(key);
        return typeof target === 'string' && allowed.has(target.trim());
    });
    if (keys.length)
        yield { keys, window: { ...args, channelIds: keys.map(resolve) } };
    // Resume only after the caller has recorded the scoped results.
    const manual = keys.filter((key) => mapping.has(key) && !found(key));
    if (manual.length)
        yield {
            keys: manual,
            window: {
                ...args,
                channelIds: manual.map(resolve),
                sourceUrls: [],
            },
        };
}
