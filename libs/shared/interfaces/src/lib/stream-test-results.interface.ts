/**
 * Persisted stream-test outcomes and hidden channels, per playlist.
 *
 * Channels are keyed by their normalized playlist URL: ids are regenerated
 * when a playlist is re-imported, while the URL survives refreshes.
 */

export type StreamTestChannelStatus = 'ok' | 'fail' | 'unknown';

export interface StreamTestChannelResult {
    status: StreamTestChannelStatus;
    /** Epoch milliseconds of the last check. */
    checkedAt: number;
}

/** `playlistId -> channelUrl -> last group-test result`. */
export type StreamTestResultStore = Record<
    string,
    Record<string, StreamTestChannelResult>
>;

/** `playlistId -> hidden channel URLs`. */
export type HiddenChannelsStore = Record<string, string[]>;

export const STREAM_TEST_RESULTS_STORE_KEY = 'stream-test-results-store';
export const HIDDEN_CHANNELS_STORE_KEY = 'hidden-channels-store';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isWellFormedStreamTestResultStore(
    value: unknown
): value is StreamTestResultStore {
    if (!isRecord(value)) return false;
    for (const results of Object.values(value)) {
        if (!isRecord(results)) return false;
        for (const result of Object.values(results)) {
            if (!isRecord(result)) return false;
            if (
                result['status'] !== 'ok' &&
                result['status'] !== 'fail' &&
                result['status'] !== 'unknown'
            ) {
                return false;
            }
            if (typeof result['checkedAt'] !== 'number') return false;
        }
    }
    return true;
}

export function normalizeStreamTestResultStore(
    value: unknown
): StreamTestResultStore {
    if (!isWellFormedStreamTestResultStore(value)) return {};
    return value;
}

export function isWellFormedHiddenChannelsStore(
    value: unknown
): value is HiddenChannelsStore {
    if (!isRecord(value)) return false;
    for (const urls of Object.values(value)) {
        if (!Array.isArray(urls)) return false;
        if (urls.some((url) => typeof url !== 'string')) return false;
    }
    return true;
}

export function normalizeHiddenChannelsStore(value: unknown): HiddenChannelsStore {
    if (!isWellFormedHiddenChannelsStore(value)) return {};
    return value;
}
