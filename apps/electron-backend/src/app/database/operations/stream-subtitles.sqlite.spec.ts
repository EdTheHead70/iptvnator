import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    clearStreamSubtitle,
    getStreamSubtitle,
    listStreamSubtitles,
    setStreamSubtitle,
} from './stream-subtitles.operations';

describe('per-stream subtitle records against initialized SQLite', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        // Build the schema the app itself creates, so the table, its unique
        // target and its cascade are the real ones.
        __databaseConnectionTestHooks.createTables(sqlite);
        __databaseConnectionTestHooks.runMigrations(sqlite);
        sqlite.exec(`
            INSERT INTO playlists (id, name, type)
                VALUES ('source-a', 'Source A', 'xtream'), ('source-b', 'Source B', 'm3u-url');
        `);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => sqlite.close());

    it('stores, reads back and overwrites one stream preference', async () => {
        await expect(
            getStreamSubtitle(db, 'source-a', 'source-a|catalog|live|1234')
        ).resolves.toBeNull();

        await expect(
            setStreamSubtitle(db, 'source-a', 'source-a|catalog|live|1234', {
                enabled: true,
                language: 'en',
            })
        ).resolves.toEqual({ success: true });

        expect(
            await getStreamSubtitle(
                db,
                'source-a',
                'source-a|catalog|live|1234'
            )
        ).toEqual(
            expect.objectContaining({
                playlistId: 'source-a',
                streamKey: 'source-a|catalog|live|1234',
                enabled: true,
                language: 'en',
            })
        );

        await setStreamSubtitle(db, 'source-a', 'source-a|catalog|live|1234', {
            enabled: false,
            language: null,
        });

        const [row] = await listStreamSubtitles(db, 'source-a');
        expect(row).toEqual(
            expect.objectContaining({
                enabled: false,
                language: null,
            })
        );
        expect(await listStreamSubtitles(db, 'source-a')).toHaveLength(1);
    });

    it('keeps the same stream key separate per playlist', async () => {
        await setStreamSubtitle(db, 'source-a', 'shared-key', {
            enabled: true,
            language: 'de',
        });
        await setStreamSubtitle(db, 'source-b', 'shared-key', {
            enabled: false,
            language: null,
        });

        expect(await getStreamSubtitle(db, 'source-a', 'shared-key')).toEqual(
            expect.objectContaining({ enabled: true, language: 'de' })
        );
        expect(await getStreamSubtitle(db, 'source-b', 'shared-key')).toEqual(
            expect.objectContaining({ enabled: false, language: null })
        );
        expect(await listStreamSubtitles(db, 'source-a')).toHaveLength(1);
        expect(await listStreamSubtitles(db, 'source-b')).toHaveLength(1);
    });

    it('clears one stream without touching its siblings', async () => {
        await setStreamSubtitle(db, 'source-a', 'source-a|vod|42', {
            enabled: true,
            language: 'en',
        });
        await setStreamSubtitle(db, 'source-a', 'source-a|episode|7:2:5', {
            enabled: true,
            language: 'fr',
        });

        await expect(
            clearStreamSubtitle(db, 'source-a', 'source-a|vod|42')
        ).resolves.toEqual({ success: true });

        expect(
            await getStreamSubtitle(db, 'source-a', 'source-a|vod|42')
        ).toBeNull();
        expect(await listStreamSubtitles(db, 'source-a')).toEqual([
            expect.objectContaining({
                streamKey: 'source-a|episode|7:2:5',
                language: 'fr',
            }),
        ]);
    });

    it('drops the preferences of a deleted playlist', async () => {
        await setStreamSubtitle(db, 'source-a', 'source-a|catalog|live|1', {
            enabled: true,
            language: 'en',
        });
        await setStreamSubtitle(db, 'source-a', 'source-a|stream|259f8fb0', {
            enabled: true,
            language: null,
        });
        await setStreamSubtitle(db, 'source-b', 'source-b|catalog|live|1', {
            enabled: true,
            language: 'en',
        });

        sqlite.prepare("DELETE FROM playlists WHERE id = 'source-a'").run();

        expect(await listStreamSubtitles(db, 'source-a')).toEqual([]);
        expect(await listStreamSubtitles(db, 'source-b')).toHaveLength(1);
        expect(
            sqlite
                .prepare(
                    "SELECT COUNT(*) AS count FROM stream_subtitles WHERE playlist_id = 'source-a'"
                )
                .get()
        ).toEqual({ count: 0 });
    });

    it('refuses a preference for a playlist that does not exist', async () => {
        await expect(
            setStreamSubtitle(db, 'missing', 'missing|catalog|live|1', {
                enabled: true,
                language: 'en',
            })
        ).rejects.toThrow();
        expect(
            sqlite
                .prepare("SELECT id FROM playlists WHERE id = 'missing'")
                .all()
        ).toEqual([]);
        expect(
            sqlite
                .prepare('SELECT COUNT(*) AS count FROM stream_subtitles')
                .get()
        ).toEqual({ count: 0 });
    });
});
