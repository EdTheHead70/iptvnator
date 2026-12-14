import type { EpgProgram } from '@iptvnator/shared/interfaces';

export interface SyntheticTitleEntry {
    readonly channel: string;
    readonly title: string;
    readonly description?: string | null;
}

/** Creates repeated one-hour entries for a captured title over the scan horizon. */
export function createSyntheticHourlyPrograms(
    entry: SyntheticTitleEntry,
    now = new Date(),
    hours = 24,
): EpgProgram[] {
    const start = new Date(now);
    start.setMinutes(0, 0, 0);
    return Array.from({ length: Math.max(0, hours) }, (_, index) => {
        const from = new Date(start.getTime() + index * 3_600_000);
        const to = new Date(from.getTime() + 3_600_000);
        return {
            start: from.toISOString(),
            stop: to.toISOString(),
            channel: entry.channel,
            title: entry.title,
            desc: entry.description ?? null,
            category: null,
        };
    });
}
