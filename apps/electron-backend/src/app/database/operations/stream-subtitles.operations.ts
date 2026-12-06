import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/**
 * What a player may change for one stream. The playlist and the stream key are
 * the identity, so they are never part of the payload.
 */
export type StreamSubtitlePayload = {
    enabled: boolean;
    /** BCP-47-ish track language, null = engine default. */
    language: string | null;
};

export async function getStreamSubtitle(
    db: AppDatabase,
    playlistId: string,
    streamKey: string
) {
    const result = await db
        .select()
        .from(schema.streamSubtitles)
        .where(
            and(
                eq(schema.streamSubtitles.playlistId, playlistId),
                eq(schema.streamSubtitles.streamKey, streamKey)
            )
        )
        .limit(1);

    return result[0] || null;
}

/**
 * Upsert the preference for one stream.
 *
 * Unlike playback positions, a missing playlist is not invented here: the
 * foreign key rejects the write, because a placeholder playlist would leak into
 * the user's source list.
 */
export async function setStreamSubtitle(
    db: AppDatabase,
    playlistId: string,
    streamKey: string,
    data: StreamSubtitlePayload
): Promise<{ success: boolean }> {
    db.transaction((tx) => {
        // .run() (synchronous), NOT .execute(): the better-sqlite3 driver's
        // .execute() defers the write to a promise that never settles inside
        // this synchronous transaction callback. See the matching note in
        // playback-position.operations.ts (issue #1137).
        tx.insert(schema.streamSubtitles)
            .values({
                playlistId,
                streamKey,
                enabled: data.enabled,
                language: data.language,
                updatedAt: sql`CURRENT_TIMESTAMP`,
            })
            .onConflictDoUpdate({
                target: [
                    schema.streamSubtitles.playlistId,
                    schema.streamSubtitles.streamKey,
                ],
                set: {
                    enabled: data.enabled,
                    language: data.language,
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                },
            })
            .run();
    });

    return { success: true };
}

/** Drop one stream's preference, restoring the "subtitles off" default. */
export async function clearStreamSubtitle(
    db: AppDatabase,
    playlistId: string,
    streamKey: string
): Promise<{ success: boolean }> {
    await db
        .delete(schema.streamSubtitles)
        .where(
            and(
                eq(schema.streamSubtitles.playlistId, playlistId),
                eq(schema.streamSubtitles.streamKey, streamKey)
            )
        );

    return { success: true };
}

export async function listStreamSubtitles(db: AppDatabase, playlistId: string) {
    return db
        .select()
        .from(schema.streamSubtitles)
        .where(eq(schema.streamSubtitles.playlistId, playlistId));
}
