/**
 * EPG Database IPC event handlers
 *
 * Only the full-text programme search is exposed to the renderer
 * (`window.electron.searchEpgPrograms`). All other EPG persistence and
 * lookups run through the EPG worker (`workers/epg-database.ts`) and
 * `epg-query.service.ts` handlers registered in `epg.events.ts`.
 */

import { sql } from 'drizzle-orm';
import { ipcMain } from 'electron';
import { epgOffsetMs, SYNTHETIC_EPG_SOURCE_URL, type ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';

/** Raw `epg_programs` columns as `db.all` returns them, plus the joined channel name. */
interface EpgSearchRow {
    channel_id: string;
    source_url?: string | null;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    icon_url: string | null;
    rating: string | null;
    episode_num: string | null;
    channel_name: string | null;
}

/**
 * `db.all` hands back snake_case columns; the bridge promises the public
 * `EpgProgram` shape (`channel`, `desc`, `iconUrl`, …), so map here or every
 * consumer sees `program.channel === undefined`.
 */
export function toSearchProgram(
    row: EpgSearchRow
): ElectronBridgeEpgSearchProgram {
    return {
        ...(row.source_url === SYNTHETIC_EPG_SOURCE_URL ? { sourceUrl: SYNTHETIC_EPG_SOURCE_URL } : {}),
        start: row.start,
        stop: row.stop,
        channel: row.channel_id,
        title: row.title,
        desc: row.description,
        category: row.category,
        iconUrl: row.icon_url,
        rating: row.rating,
        episodeNum: row.episode_num,
        channelName: row.channel_name ?? null,
    };
}

const loggerLabel = '[EPG DB]';

/**
 * Full-text search EPG programs using FTS5 with LIKE fallback
 * Handles Cyrillic and other Unicode text properly
 * Includes channel display name via JOIN
 *
 * `fromMs` keeps the hits to programmes the viewer can still watch or record:
 * without it a search over a full guide is answered by months of finished
 * programmes, because the oldest matches fill the limit.
 */
ipcMain.handle(
    'EPG_DB_SEARCH_PROGRAMS',
    async (_event, searchTerm: string, limit = 50, fromMs?: number, displayOffsetMinutes = 0) => {
        try {
            const db = await getDatabase();
            const trimmedTerm = searchTerm.trim();

            if (!trimmedTerm) {
                return [];
            }

            // Use LIKE for substring matching (works better with Cyrillic)
            // This is more intuitive for users expecting exact substring matches
            const likePattern = `%${trimmedTerm}%`;

            // JOIN with epg_channels to get channel display name. Callers
            // that search on behalf of a viewer pass `fromMs`, which drops the
            // programmes that already ended; archive/catch-up lookups keep
            // reading the past by omitting it.
            const fromIso = Number.isFinite(fromMs)
                ? new Date(fromMs as number).toISOString()
                : null;
            const offset = epgOffsetMs(displayOffsetMinutes);
            const capturedFrom = fromIso && offset ? new Date(Date.parse(fromIso) + offset).toISOString() : fromIso;
            const cutoff = fromIso && capturedFrom && offset
                ? sql`AND ((coalesce(p.source_url, '') <> ${SYNTHETIC_EPG_SOURCE_URL} AND datetime(p.stop) >= datetime(${fromIso})) OR (p.source_url = ${SYNTHETIC_EPG_SOURCE_URL} AND datetime(p.stop) >= datetime(${capturedFrom})))`
                : fromIso ? sql`AND datetime(p.stop) >= datetime(${fromIso})` : sql``;
            const results = (await db.all(sql`
                SELECT
                    p.*,
                    c.display_name as channel_name
                FROM epg_programs p
                LEFT JOIN epg_channels c ON p.channel_id = c.id
                WHERE (
                    p.title LIKE ${likePattern}
                    OR p.description LIKE ${likePattern}
                    OR p.category LIKE ${likePattern}
                )
                ${cutoff}
                ORDER BY p.start
                LIMIT ${limit}
            `)) as EpgSearchRow[];

            return results.map(toSearchProgram);
        } catch (error) {
            console.error(loggerLabel, 'Error searching EPG programs:', error);
            throw error;
        }
    }
);
