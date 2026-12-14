/**
 * Stability vote across grabs of the same channel: the overlay title is
 * static while it is displayed, so identical reads confirm it, while
 * credits rolls and scene transitions (which differ grab-to-grab) are
 * discarded instead of becoming false titles.
 */
export function agreeOnTitle(
    reads: readonly string[],
    minAgree: number
): string | null {
    const tally = new Map<string, number>();
    for (const read of reads) {
        if (read) {
            tally.set(read, (tally.get(read) ?? 0) + 1);
        }
    }
    const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best === undefined || best[1] < minAgree) return null;
    const tokens = best[0].split(/\s+/);
    // A repeated incomplete read is not confirmation when another frame
    // contains those words plus additional title words. Retry; never invent
    // the missing words or promote a single unconfirmed longer read.
    if (reads.some((read) => isIncomplete(tokens, read.split(/\s+/))))
        return null;
    return best[0];
}

function isIncomplete(
    candidate: readonly string[],
    fuller: readonly string[]
): boolean {
    if (fuller.length <= candidate.length) return false;
    let cursor = 0;
    for (const token of candidate) {
        cursor = fuller.indexOf(token, cursor);
        if (cursor < 0) return false;
        cursor++;
    }
    return true;
}
