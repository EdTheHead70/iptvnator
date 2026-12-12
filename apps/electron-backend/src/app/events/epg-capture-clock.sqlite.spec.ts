import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('finds captured programmes at the wall clock under positive and negative guide offsets', () => {
    const url = (file: string) => pathToFileURL(resolve(file)).href;
    const script = `
        import assert from 'node:assert/strict';
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(url('libs/shared/database/src/lib/connection.ts'))});
        const { airingAtSourceClock } = await import(${JSON.stringify(url('apps/electron-backend/src/app/events/epg-capture-clock.ts'))});
        const { guideWindowCondition } = await import(${JSON.stringify(url('apps/electron-backend/src/app/events/epg-guide-query.service.ts'))});
        const { normalizeGuideWindow } = await import(${JSON.stringify(url('apps/electron-backend/src/app/events/epg-guide-window.util.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.epgChannels).values({ id: 'example', displayName: 'Example Cinema', sourceUrl: 'synthetic://on-screen-titles' }).run();
        db.insert(schema.epgPrograms).values({ channelId: 'example', title: 'Example Film', sourceUrl: 'synthetic://on-screen-titles', start: '2026-01-01T12:00:00.000Z', stop: '2026-01-01T13:00:00.000Z' }).run();
        for (const offset of [-60, 60]) {
            const now = Date.parse('2026-01-01T12:30:00Z') - offset * 60000;
            const rows = db.select().from(schema.epgPrograms).where(airingAtSourceClock(new Date(now).toISOString(), offset)).all();
            assert.equal(rows.length, 1);
            const window = normalizeGuideWindow({ channelIds: ['example'], fromMs: now, toMs: now + 1800000, displayOffsetMinutes: offset });
            const guide = db.select().from(schema.epgPrograms).where(guideWindowCondition(['example'], window)).all();
            assert.equal(guide.length, 1);
        }
        assert.equal(db.select().from(schema.epgPrograms).all()[0].start, '2026-01-01T12:00:00.000Z');
        sqlite.close();
        console.log('capture clock SQLite assertions passed');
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
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        )
    ).toContain('capture clock SQLite assertions passed');
});
