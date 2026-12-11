/**
 * Synthetic EPG writes against a real database with the production schema.
 * The mocked-writer specs cannot observe the constraint interactions the
 * feature relies on: source isolation, self-mapping resolution and the
 * per-channel future replace.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import * as shared from '@iptvnator/shared/database';
import { SYNTHETIC_EPG_SOURCE_URL } from '@iptvnator/shared/interfaces';
import { SyntheticEpgWriter } from './synthetic-epg-writer';

/** Raw handle for assertions; the Drizzle handle wraps the same file. */
const rawDb = () => new Database(shared.getDatabasePath());

describe('SyntheticEpgWriter against a real SQLite database', () => {
    let dataDirectory: string;
    let db: shared.DatabaseInstance;
    let writer: SyntheticEpgWriter;

    beforeAll(async () => {
        dataDirectory = mkdtempSync(join(tmpdir(), 'iptvnator-synthetic-epg-'));
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        db = await shared.initDatabase();
        writer = new SyntheticEpgWriter(db as never);
    });

    afterAll(async () => {
        await shared.closeDatabase();
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        rmSync(dataDirectory, { recursive: true, force: true });
    });

    it('writes a channel and program into the synthetic source', async () => {
        await writer.writeTitle({
            channelKey: 'skystore18',
            displayName: 'UK: Sky Store 18 HD',
            title: 'Example Movie Title',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
        });

        const program = rawDb()
            .prepare(
                'SELECT channel_id, title, start, stop, source_url FROM epg_programs WHERE channel_id = ?'
            )
            .get('skystore18');
        expect(program).toEqual({
            channel_id: 'skystore18',
            title: 'Example Movie Title',
            start: '2026-12-11T10:00:00',
            stop: '2026-12-12T10:00:00',
            source_url: SYNTHETIC_EPG_SOURCE_URL,
        });
    });

    it('writes a self-mapping so portal-scoped keys resolve', async () => {
        await writer.writeTitle({
            channelKey: 'xtream:7:1042',
            displayName: 'Example Portal Channel',
            title: 'Example Movie Title',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
            playlistId: '7',
        });

        const mapping = rawDb()
            .prepare(
                'SELECT epg_channel_id, playlist_id FROM epg_channel_mappings WHERE channel_key = ?'
            )
            .get('xtream:7:1042');
        expect(mapping).toEqual({
            epg_channel_id: 'xtream:7:1042',
            playlist_id: '7',
        });
    });

    it('replaces a stale overlapping window when the title changes', async () => {
        // Yesterday's window still extends into today: it must be replaced.
        await writer.writeTitle({
            channelKey: 'rotating',
            displayName: 'Rotating',
            title: 'Yesterday Movie',
            startIso: '2026-12-10T10:00:00',
            stopIso: '2026-12-11T18:00:00',
        });
        await writer.writeTitle({
            channelKey: 'rotating',
            displayName: 'Rotating',
            title: 'Today Movie',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
        });

        const titles = rawDb()
            .prepare(
                'SELECT title, stop FROM epg_programs WHERE channel_id = ? ORDER BY title'
            )
            .all('rotating');
        expect(titles).toEqual([
            { title: 'Today Movie', stop: '2026-12-12T10:00:00' },
        ]);
    });

    it('keeps a contiguous finished window when the new one starts after it', async () => {
        await writer.writeTitle({
            channelKey: 'contiguous',
            displayName: 'Contiguous',
            title: 'Yesterday Movie',
            startIso: '2026-12-10T10:00:00',
            stopIso: '2026-12-11T10:00:00',
        });
        await writer.writeTitle({
            channelKey: 'contiguous',
            displayName: 'Contiguous',
            title: 'Today Movie',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
        });

        const titles = rawDb()
            .prepare(
                'SELECT title FROM epg_programs WHERE channel_id = ? ORDER BY title'
            )
            .all('contiguous');
        expect(titles.map((t) => t.title)).toEqual([
            'Today Movie',
            'Yesterday Movie',
        ]);
    });

    it('keeps synthetic rows isolated from XMLTV imports', async () => {        rawDb()
            .prepare(
                'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
            )
            .run(
                'skystore18',
                '2026-12-11T09:00:00',
                '2026-12-11T09:30:00',
                'Guide Show',
                'https://guide.example.com/epg.xml'
            );

        await writer.clearAll();

        const rows = rawDb()
            .prepare('SELECT source_url FROM epg_programs WHERE channel_id = ?')
            .all('skystore18');
        expect(rows).toEqual([
            { source_url: 'https://guide.example.com/epg.xml' },
        ]);
        // Synthetic-only channels are removed; channels another source still
        // references survive (a hard delete would cascade into that source's
        // programs).
        expect(
            rawDb()
                .prepare('SELECT COUNT(*) AS n FROM epg_channels WHERE id = ?')
                .get('xtream:7:1042')
        ).toEqual({ n: 0 });
        expect(
            rawDb()
                .prepare('SELECT COUNT(*) AS n FROM epg_channels WHERE id = ?')
                .get('skystore18')
        ).toEqual({ n: 1 });
    });

    it('does not overwrite an existing manual mapping', async () => {
        // A channel already mapped to a real guide keeps that mapping:
        // re-scanning must not silently repoint it at the synthetic row.
        await writer.writeTitle({
            channelKey: 'manual-mapped',
            displayName: 'Manual Mapped',
            title: 'First Read',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
        });
        // The user (or an import) then maps the channel to a real guide.
        rawDb()
            .prepare(
                "UPDATE epg_channel_mappings SET epg_channel_id = 'guide-channel' WHERE channel_key = 'manual-mapped'"
            )
            .run();

        await writer.writeTitle({
            channelKey: 'manual-mapped',
            displayName: 'Manual Mapped',
            title: 'Second Read',
            startIso: '2026-12-11T11:00:00',
            stopIso: '2026-12-12T11:00:00',
        });

        const mapping = rawDb()
            .prepare(
                'SELECT epg_channel_id FROM epg_channel_mappings WHERE channel_key = ?'
            )
            .get('manual-mapped');
        expect(mapping).toEqual({ epg_channel_id: 'guide-channel' });
    });

    it('reports channels with any guide coverage as already covered', async () => {
        // 'skystore18' has a live synthetic window; a fresh XMLTV program
        // covers another channel; the third has nothing at all.
        await writer.writeTitle({
            channelKey: 'skystore18',
            displayName: 'UK: Sky Store 18 HD',
            title: 'Example Movie Title',
            startIso: '2026-12-11T10:00:00',
            stopIso: '2026-12-12T10:00:00',
        });
        rawDb()
            .prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            )
            .run(
                'xmltv-covered',
                'Guide Covered',
                'https://guide.example.com/epg.xml'
            );
        rawDb()
            .prepare(
                'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
            )
            .run(
                'xmltv-covered',
                '2026-12-11T09:00:00',
                '2026-12-11T09:30:00',
                'Guide Show',
                'https://guide.example.com/epg.xml'
            );
        const covered = await writer.coveredChannelKeys(
            [
                { channelKey: 'skystore18', displayName: 'UK: Sky Store 18 HD' },
                { channelKey: 'xmltv-covered', displayName: 'Guide Covered' },
                { channelKey: 'uncovered', displayName: 'Uncovered' },
            ],
            '2026-12-11T12:00:00'
        );
        expect(covered.has('skystore18')).toBe(true);
        expect(covered.has('xmltv-covered')).toBe(true);
        expect(covered.has('uncovered')).toBe(false);
    });

    it('reports display-name guide matches as covered', async () => {
        // The lookup ladder resolves by display name when no mapping or id
        // match exists; a scan must not self-map over that resolution.
        rawDb()
            .prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            )
            .run(
                'guide:by-name',
                'UK: Sky Store Movies',
                'https://guide.example.com/epg.xml'
            );
        const covered = await writer.coveredChannelKeys(
            [
                {
                    channelKey: 'unmapped-name-match',
                    displayName: 'uk: sky store movies',
                },
            ],
            '2026-12-11T12:00:00'
        );
        expect(covered.has('unmapped-name-match')).toBe(true);
    });
});
