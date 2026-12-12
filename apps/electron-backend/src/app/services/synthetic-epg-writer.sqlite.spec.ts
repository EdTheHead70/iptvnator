import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('writes hourly repeats atomically while preserving other EPG data and completed slots', () => {
    const moduleUrl = (file: string) =>
        pathToFileURL(resolve(process.cwd(), file)).href;
    const script = `
        import assert from 'node:assert/strict';
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { SyntheticEpgWriter } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/services/synthetic-epg-writer.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) {
                if (!String(error).includes('duplicate column name')) throw error;
            }
        }
        const db = drizzle(sqlite, { schema });
        const writer = new SyntheticEpgWriter(db);
        const source = 'synthetic://on-screen-titles';
        const hour = 3600000;
        const start = Date.parse('2026-01-01T12:20:00.000Z');
        const iso = (value) => new Date(value).toISOString();
        const input = (from, hours, title = 'Example Film') => ({
            channelKey: 'example-cinema', displayName: 'Example Cinema', title,
            startIso: iso(from), stopIso: iso(from + hours * hour),
        });
        const rows = () => sqlite.prepare('SELECT start, stop, title FROM epg_programs WHERE channel_id = ? AND source_url = ? ORDER BY start').all('example-cinema', source);
        await writer.writeTitle(input(start, 24));
        assert.equal(rows().length, 24);
        rows().forEach((row, i) => {
            assert.equal(row.start, iso(start + i * hour));
            assert.equal(row.stop, iso(start + (i + 1) * hour));
            assert.equal(row.title, 'Example Film');
        });
        db.insert(schema.epgPrograms).values({ channelId: 'example-cinema',
            sourceUrl: 'https://guide.example/epg.xml', start: iso(start), stop: iso(start + 48 * hour), title: 'Example Guide' }).run();
        sqlite.prepare('INSERT INTO epg_channel_mappings(channel_key, epg_channel_id) VALUES (?, ?) ON CONFLICT(channel_key) DO UPDATE SET epg_channel_id = excluded.epg_channel_id').run('example-cinema', 'example-real-guide');
        await writer.writeTitle({ ...input(start, 24), channelKey: 'example-other' });
        await writer.writeTitle(input(start + 3 * hour, 24, 'Example Replacement'));
        assert.equal(rows().length, 27);
        assert.equal(rows().filter(row => row.title === 'Example Film').length, 3);
        assert.equal(rows().filter(row => row.title === 'Example Replacement').length, 24);
        await writer.writeTitle(input(start + 3 * hour, 24, 'Example Replacement'));
        assert.equal(rows().length, 27, 'repeating a scan must not duplicate slots');
        assert.equal(sqlite.prepare('SELECT count(*) AS count FROM epg_programs WHERE channel_id = ?').get('example-other').count, 24);
        assert.equal(sqlite.prepare('SELECT title FROM epg_programs WHERE source_url = ?').get('https://guide.example/epg.xml').title, 'Example Guide');
        assert.equal(sqlite.prepare('SELECT epg_channel_id FROM epg_channel_mappings WHERE channel_key = ?').get('example-cinema').epg_channel_id, 'example-real-guide');
        const before = rows();
        sqlite.exec("CREATE TRIGGER reject_example BEFORE INSERT ON epg_programs WHEN NEW.title = 'Example Rejected' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
        await assert.rejects(writer.writeTitle(input(start + 4 * hour, 24, 'Example Rejected')));
        assert.deepEqual(rows(), before, 'failed insert must roll back deletion');
        sqlite.exec('DROP TRIGGER reject_example');
        await writer.writeTitle(input(start + 3 * hour, 2.5, 'Example Short Period'));
        const shortened = rows().filter(row => row.title === 'Example Short Period');
        assert.equal(shortened.length, 3);
        assert.equal(shortened[2].stop, iso(start + 5.5 * hour));
        await assert.rejects(writer.writeTitle(input(start, 0)));
        sqlite.close();
        console.log('hourly EPG SQLite assertions passed');
    `;
    expect(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    ).toContain('hourly EPG SQLite assertions passed');
});
