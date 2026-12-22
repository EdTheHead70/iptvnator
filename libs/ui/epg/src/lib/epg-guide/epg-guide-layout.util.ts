import { EpgProgram } from '@iptvnator/shared/interfaces';
import { addDays } from 'date-fns';
export {
    buildGuideTicks,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideXForMs,
    type EpgGuideTick,
} from '@iptvnator/shared/epg';
import { parseEpgDateKey } from '../epg-date';
import {
    buildTimelineBlocks,
    classifyTimelineWhen,
    TIMELINE_MINUTE_MS,
    TimelineAxis,
    TimelineBlock,
} from '../epg-timeline/epg-timeline.utils';
import {
    buildTimelineRenderItems,
    TimelineRenderBlock,
} from '../epg-timeline/epg-timeline-render.util';

/** Pixels per hour. */
export const EPG_GUIDE_ZOOM_MIN = 120;
export const EPG_GUIDE_ZOOM_MAX = 480;
export const EPG_GUIDE_ZOOM_STEP = 20;
export const EPG_GUIDE_ZOOM_DEFAULT = 240;

export type EpgGuideDensity = 'comfortable' | 'compact';
export const EPG_GUIDE_ROW_HEIGHT_PX: Record<EpgGuideDensity, number> = {
    comfortable: 60,
    compact: 44,
};
export const EPG_GUIDE_CHANNEL_COLUMN_PX = 232;
/** Rows loaded ahead of the rendered range, in each direction. */
export const EPG_GUIDE_ROW_BUFFER = 10;

export function findGuideProgramme(
    blocks: readonly TimelineRenderBlock[],
    programme: TimelineRenderBlock['block'] | undefined
): number {
    return programme
        ? blocks.findIndex(
              ({ block }) =>
                  block.startMs === programme.startMs &&
                  block.stopMs === programme.stopMs &&
                  block.program.title === programme.program.title
          )
        : -1;
}

/**
 * Guide rows are shorter (44–60px) than the timeline ribbon, so the shared
 * `TIMELINE_MIN_BLOCK_WIDTH_PX`/`TIMELINE_BLOCK_GAP_PX` floor (40px/4px) is
 * too generous here — it would make `tierFor`'s micro branch unreachable at
 * common zoom levels. The guide uses its own, tighter floor and gap.
 */
export const EPG_GUIDE_MIN_BLOCK_WIDTH_PX = 14;
export const EPG_GUIDE_BLOCK_GAP_PX = 3;

/** One selected day in DISPLAY time (local midnight to local midnight). */
export interface EpgGuideDayAxis extends TimelineAxis {
    readonly dayKey: string;
}

export interface EpgGuideRowLayoutOptions {
    readonly axis: EpgGuideDayAxis;
    readonly hourWidthPx: number;
    readonly nowMs: number;
    readonly offsetMinutes: number;
    readonly canWatch?: (program: EpgProgram) => boolean;
}

/**
 * A DST transition day is 23 or 25 hours, not 24 — `addDays` walks the
 * calendar (local midnight to local midnight), so `endMs - startMs` is not a
 * fixed constant. `guideTrackWidthPx` and `buildGuideTicks` below derive their
 * geometry from that span instead of assuming a 24-hour day.
 */
export function buildGuideDayAxis(dayKey: string): EpgGuideDayAxis {
    const start = parseEpgDateKey(dayKey);
    return {
        dayKey,
        startMs: start.getTime(),
        endMs: addDays(start, 1).getTime(),
    };
}

// A channel can receive several schedules. Keep the first listing for an
// identical slot, ignore contained repeats and let a later show take over
// at its start. Only adjust display times, never the source used for replay.
export function resolveGuideOverlaps(sorted: TimelineBlock[], nowMs: number) {
    const lane: TimelineBlock[] = [];
    for (const block of sorted) {
        const previous = lane[lane.length - 1];
        if (previous && previous.stopMs > block.startMs) {
            if (block.startMs === previous.startMs) {
                if (block.stopMs > previous.stopMs) lane[lane.length - 1] = block;
                continue;
            }
            if (block.stopMs <= previous.stopMs) continue;
            lane[lane.length - 1] = {
                ...previous,
                stopMs: block.startMs,
                durationMin: (block.startMs - previous.startMs) / TIMELINE_MINUTE_MS,
                when: classifyTimelineWhen(previous.startMs, block.startMs, nowMs),
            };
        }
        lane.push(block);
    }
    return lane;
}

/**
 * Positioned blocks for one channel row, sharing the timeline's block maths
 * (`buildTimelineBlocks` → `buildTimelineRenderItems`) so both guides agree
 * on tiers and the on-now fill, though the guide applies its own tighter
 * minimum width and gap (`EPG_GUIDE_MIN_BLOCK_WIDTH_PX`/
 * `EPG_GUIDE_BLOCK_GAP_PX`) sized for its shorter rows. Programmes are shifted
 * into display time by `offsetMinutes` and compared with the wall-clock
 * `nowMs` (the display form of the EPG offset contract). Short-run grouping
 * is off: a grid row has no room for group chips.
 *
 * A programme that started the previous day and is still airing keeps a
 * negative `leftPx` (it is not re-clamped to the axis start) — the caller's
 * lane must clip with `overflow: hidden` rather than relying on layout to
 * hide the offscreen portion.
 */
export function buildGuideRowBlocks(
    programs: readonly EpgProgram[],
    options: EpgGuideRowLayoutOptions
): TimelineRenderBlock[] {
    const { axis, hourWidthPx, nowMs, offsetMinutes, canWatch } = options;
    const blocks = buildTimelineBlocks(
        programs,
        axis,
        nowMs,
        offsetMinutes
    ).filter(
        (block) => block.stopMs > axis.startMs && block.startMs < axis.endMs
    );
    const lane = resolveGuideOverlaps(blocks, nowMs);
    const items = buildTimelineRenderItems(lane, hourWidthPx / 60, {
        minWidthPx: EPG_GUIDE_MIN_BLOCK_WIDTH_PX,
        gapPx: EPG_GUIDE_BLOCK_GAP_PX,
        allowGroup: false,
        nowMs,
        archivePlaybackAvailable: canWatch !== undefined,
    });
    return items
        .filter((item): item is TimelineRenderBlock => item.kind === 'block')
        .map((item, index, blocks) => {
            // The minimum card width is only safe when there is room for it.
            const next = blocks[index + 1];
            const widthPx = next && next.leftPx > item.leftPx
                ? Math.min(item.widthPx, next.leftPx - item.leftPx)
                : item.widthPx;
            const canCatchUp = item.canCatchUp && !!canWatch?.(item.block.program);
            return widthPx === item.widthPx && canCatchUp === item.canCatchUp
                ? item
                : { ...item, widthPx, canCatchUp };
        });
}
