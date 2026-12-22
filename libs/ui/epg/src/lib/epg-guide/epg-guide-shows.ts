import { EpgProgram, foldSearchText } from '@iptvnator/shared/interfaces';
import {
    buildTimelineBlocks,
    TimelineAxis,
} from '../epg-timeline/epg-timeline.utils';
import { resolveGuideOverlaps } from './epg-guide-layout.util';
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
    axis: TimelineAxis,
    offset: number,
    locale: string
): GuideShow[] {
    const groups = new Map<string, GuideShow>();
    for (const channel of channels) {
        const sorted = buildTimelineBlocks(
            listings.get(channel.id) ?? [],
            axis,
            axis.startMs,
            offset
        ).filter((b) => b.stopMs > axis.startMs && b.startMs < axis.endMs);
        for (const {
            program,
            startMs: start,
            stopMs: stop,
        } of resolveGuideOverlaps(sorted, axis.startMs)) {
            const title = program.title?.trim().replace(/\s+/g, ' ');
            if (!title || start >= stop) continue;
            const key = showKey(title);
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
