import { and, eq, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
    epgOffsetMs,
    SYNTHETIC_EPG_SOURCE_URL,
} from '@iptvnator/shared/interfaces';
import * as schema from '../database/schema';

/** Raw imported guides use provider time; generated rows are stored in capture time. */
export function airingAtSourceClock(
    providerNow: string,
    offsetMinutes = 0
): SQL {
    const at = (now: string) =>
        and(
            sql`datetime(${schema.epgPrograms.start}) <= datetime(${now})`,
            sql`datetime(${schema.epgPrograms.stop}) >= datetime(${now})`
        ) as SQL;
    const offset = epgOffsetMs(offsetMinutes);
    if (!offset) return at(providerNow);
    const wall = new Date(Date.parse(providerNow) + offset);
    const imported = and(
        or(
            isNull(schema.epgPrograms.sourceUrl),
            ne(schema.epgPrograms.sourceUrl, SYNTHETIC_EPG_SOURCE_URL)
        ),
        at(providerNow)
    );
    if (!Number.isFinite(wall.getTime())) return imported as SQL;
    return or(
        imported,
        and(
            eq(schema.epgPrograms.sourceUrl, SYNTHETIC_EPG_SOURCE_URL),
            at(wall.toISOString())
        )
    ) as SQL;
}
