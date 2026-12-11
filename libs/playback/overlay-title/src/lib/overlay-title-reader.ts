/**
 * Stability vote across grabs of the same channel: the overlay title is
 * static while it is displayed, so identical reads confirm it, while
 * credits rolls and scene transitions (which differ grab-to-grab) are
 * discarded instead of becoming false titles.
 */
export function agreeOnTitle(
    reads: readonly string[],
    minAgree: number,
): string | null {
    const tally = new Map<string, number>();
    for (const read of reads) {
        if (read) {
            tally.set(read, (tally.get(read) ?? 0) + 1);
        }
    }
    const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    return best !== undefined && best[1] >= minAgree ? best[0] : null;
}
