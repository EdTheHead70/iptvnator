import { EpgProgram, foldSearchText } from '@iptvnator/shared/interfaces';
import { getProgramTimeMs } from '../epg-program.utils';
import { EpgGuideChannel } from './epg-guide-source';

export interface ShowAiring {
    channel: EpgGuideChannel;
    program: EpgProgram;
    start: number;
    stop: number;
}

export interface GuideShow {
    key: string;
    title: string;
    airings: ShowAiring[];
}

// Keep numbers and years, but tolerate case, spacing and punctuation jitter.
export function showKey(title: string): string {
    const folded = foldSearchText(title.trim());
    return (
        folded
            .replace(/[.’']/gu, '')
            .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
            .trim() || folded
    );
}

export function collectShows(
    channels: readonly EpgGuideChannel[],
    listings: ReadonlyMap<string, readonly EpgProgram[]>,
    startMs: number,
    endMs: number,
    offset: number,
    locale: string
): GuideShow[] {
    const groups = new Map<string, GuideShow>();
    for (const channel of channels) {
        const seen = new Set<string>();
        for (const program of listings.get(channel.id) ?? []) {
            const title = program.title?.trim().replace(/\s+/g, ' ');
            if (!title) continue;
            const start = getProgramTimeMs(
                program.start,
                program.startTimestamp,
                offset
            );
            const stop = getProgramTimeMs(
                program.stop,
                program.stopTimestamp,
                offset
            );
            if (!(start < endMs && stop > startMs && start < stop)) continue;
            const key = showKey(title);
            const slot = JSON.stringify([key, start, stop]);
            if (seen.has(slot)) continue;
            seen.add(slot);
            let group = groups.get(key);
            if (!group) {
                group = { key, title, airings: [] };
                groups.set(key, group);
            }
            group.airings.push({ channel, program, start, stop });
        }
    }
    const order = new Intl.Collator(locale, {
        numeric: true,
        sensitivity: 'base',
    });
    for (const group of groups.values()) {
        group.airings.sort(
            (a, b) =>
                a.start - b.start ||
                order.compare(a.channel.name, b.channel.name)
        );
    }
    return [...groups.values()].sort((a, b) => order.compare(a.title, b.title));
}

export type ShowPeriod = 'all' | 'live' | 'upcoming';

export function groupTimes(airings: ShowAiring[], now: number) {
    const slots: {
        start: number;
        live: boolean;
        channels: EpgGuideChannel[];
    }[] = [];
    for (const item of airings) {
        const live = item.start <= now && item.stop > now;
        let slot = slots[slots.length - 1];
        if (!slot || slot.start !== item.start || slot.live !== live) {
            slot = { start: item.start, live, channels: [] };
            slots.push(slot);
        }
        slot.channels.push(item.channel);
    }
    return slots;
}
