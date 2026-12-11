import { and, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database/database.types';
import { SYNTHETIC_EPG_SOURCE_URL } from '@iptvnator/shared/interfaces';

/** A window expiring within this margin is treated as already due. */
const REFRESH_MARGIN_MS = 60 * 60 * 1000;

/**
 * Writes scanned on-screen titles into the dedicated synthetic EPG source.
 *
 * Channel id equals the renderer's EPG lookup key, so the existing lookup
 * ladder (mapping → candidate index) resolves these programs without new
 * query code; a self-mapping row makes portal-scoped keys resolve too.
 * Rows never mix with XMLTV imports (source_url isolation) and a per-channel
 * future delete keeps stale windows from accumulating when a title changes.
 */
export class SyntheticEpgWriter {
    constructor(private readonly db: AppDatabase) {}

    async writeTitle(input: {
        channelKey: string;
        displayName: string;
        title: string;
        startIso: string;
        stopIso: string;
        playlistId?: string;
    }): Promise<void> {
        await this.upsertChannel(input);
        await this.replaceFutureProgram(input);
        await this.upsertSelfMapping(input);
    }

    /** Program-less synthetic channels count as orphans elsewhere. */
    private async upsertChannel(input: {
        channelKey: string;
        displayName: string;
    }): Promise<void> {
        await this.db
            .insert(schema.epgChannels)
            .values({
                id: input.channelKey,
                displayName: input.displayName,
                sourceUrl: SYNTHETIC_EPG_SOURCE_URL,
            })
            .onConflictDoUpdate({
                target: schema.epgChannels.id,
                set: {
                    displayName: input.displayName,
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                },
            });

        await this.db
            .insert(schema.epgChannelSources)
            .values({
                channelId: input.channelKey,
                sourceUrl: SYNTHETIC_EPG_SOURCE_URL,
                displayName: input.displayName,
            })
            .onConflictDoUpdate({
                target: [
                    schema.epgChannelSources.channelId,
                    schema.epgChannelSources.sourceUrl,
                ],
                set: {
                    displayName: input.displayName,
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                },
            });
    }

    /** Drop this channel's not-yet-ended windows, then write the new one. */
    private async replaceFutureProgram(input: {
        channelKey: string;
        title: string;
        startIso: string;
        stopIso: string;
    }): Promise<void> {
        await this.db
            .delete(schema.epgPrograms)
            .where(
                and(
                    eq(schema.epgPrograms.channelId, input.channelKey),
                    eq(schema.epgPrograms.sourceUrl, SYNTHETIC_EPG_SOURCE_URL),
                    gt(schema.epgPrograms.stop, input.startIso),
                ),
            );

        await this.db.insert(schema.epgPrograms).values({
            channelId: input.channelKey,
            start: input.startIso,
            stop: input.stopIso,
            title: input.title,
            sourceUrl: SYNTHETIC_EPG_SOURCE_URL,
        });
    }

    /** Portal-scoped keys only resolve through epg_channel_mappings. */
    private async upsertSelfMapping(input: {
        channelKey: string;
        playlistId?: string;
    }): Promise<void> {
        // Insert-only: a channel the user already mapped to a real guide
        // keeps that mapping; the synthetic self-mapping fills only gaps.
        await this.db
            .insert(schema.epgChannelMappings)
            .values({
                channelKey: input.channelKey,
                epgChannelId: input.channelKey,
                playlistId: input.playlistId ?? null,
            })
            .onConflictDoNothing({
                target: schema.epgChannelMappings.channelKey,
            });
    }

    /** Manual re-scan / opt-out cleanup: remove the whole synthetic source. */
    async clearAll(): Promise<void> {
        await this.db
            .delete(schema.epgPrograms)
            .where(eq(schema.epgPrograms.sourceUrl, SYNTHETIC_EPG_SOURCE_URL));
        await this.db
            .delete(schema.epgChannelSources)
            .where(
                eq(schema.epgChannelSources.sourceUrl, SYNTHETIC_EPG_SOURCE_URL),
            );
        // Channels are shared across sources; deleting the row would cascade
        // into other sources' programs. Remove only synthetic-owned orphans,
        // mirroring the import pipeline's orphan handling.
        await this.db.run(sql`
            DELETE FROM epg_channels
            WHERE source_url = ${SYNTHETIC_EPG_SOURCE_URL}
              AND NOT EXISTS (
                  SELECT 1 FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);
    }

    /** Titles older than the retention horizon can no longer be airing. */
    async pruneOlderThan(cutoffIso: string): Promise<void> {
        await this.db
            .delete(schema.epgPrograms)
            .where(
                and(
                    eq(
                        schema.epgPrograms.sourceUrl,
                        SYNTHETIC_EPG_SOURCE_URL,
                    ),
                    lt(schema.epgPrograms.stop, cutoffIso),
                ),
            );
    }

    /**
     * Channels that already have guide coverage and skip the scan:
     * a synthetic window still airing, a program from a real guide, or a
     * guide channel matching the display name (the lookup ladder would
     * resolve it there, so a synthetic self-mapping must not shadow it).
     * The candidate's own synthetic metadata never counts — after the
     * 24-hour window expires the channel must be re-readable. Queries run
     * in bounded chunks; large guides never materialize into memory.
     */
    async coveredChannelKeys(
        channels: readonly { channelKey: string; displayName: string }[],
        nowIso: string,
    ): Promise<Set<string>> {
        if (channels.length === 0) {
            return new Set();
        }
        const covered = new Set<string>();
        const CHUNK = 400;
        for (let offset = 0; offset < channels.length; offset += CHUNK) {
            const chunk = channels.slice(offset, offset + CHUNK);
            const keys = chunk.map((c) => c.channelKey);

            // Refresh margin: a window that expires before the next daily
            // tick must not count as covered, or late channels in the pass
            // would go guideless for a day.
            const refreshCutoffIso = new Date(
                Date.parse(nowIso) + REFRESH_MARGIN_MS,
            ).toISOString();
            const synthetic = await this.db
                .selectDistinct({ id: schema.epgPrograms.channelId })
                .from(schema.epgPrograms)
                .where(
                    and(
                        eq(
                            schema.epgPrograms.sourceUrl,
                            SYNTHETIC_EPG_SOURCE_URL,
                        ),
                        gt(schema.epgPrograms.stop, refreshCutoffIso),
                        inArray(schema.epgPrograms.channelId, keys),
                    ),
                );
            synthetic.forEach((row) => covered.add(row.id));

            const guided = await this.db
                .selectDistinct({ id: schema.epgPrograms.channelId })
                .from(schema.epgPrograms)
                .where(
                    and(
                        ne(
                            schema.epgPrograms.sourceUrl,
                            SYNTHETIC_EPG_SOURCE_URL,
                        ),
                        inArray(schema.epgPrograms.channelId, keys),
                    ),
                );
            guided.forEach((row) => covered.add(row.id));

            // Display-name matches: only guide channels that are not the
            // candidate's own synthetic row cover it.
            const names = new Set(
                chunk
                    .map((c) => c.displayName.trim().toLowerCase())
                    .filter(Boolean),
            );
            if (names.size > 0) {
                const rows = await this.db
                    .select({
                        id: schema.epgChannels.id,
                        name: schema.epgChannels.displayName,
                    })
                    .from(schema.epgChannels)
                    .where(
                        and(
                            ne(
                                schema.epgChannels.sourceUrl,
                                SYNTHETIC_EPG_SOURCE_URL,
                            ),
                            inArray(
                                sql`lower(${schema.epgChannels.displayName})`,
                                [...names],
                            ),
                        ),
                    );
                for (const candidate of chunk) {
                    const name = candidate.displayName.trim().toLowerCase();
                    if (!name) continue;
                    const coveredByGuideName = rows.some(
                        (row) =>
                            row.name?.toLowerCase() === name &&
                            row.id !== candidate.channelKey,
                    );
                    if (coveredByGuideName) {
                        covered.add(candidate.channelKey);
                    }
                }
            }
        }
        return covered;
    }
}
