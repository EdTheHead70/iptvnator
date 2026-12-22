import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SUPER_SPORTS_PAK } from '@iptvnator/shared/interfaces';
import { scheduleFolder, saveSchedule } from './schedule-storage';

it('publishes complete snapshots and keeps the previous copy after a failed write', async () => {
    const root = await mkdtemp(join(tmpdir(), 'epg profile '));
    const url = SUPER_SPORTS_PAK.url;
    const folder = scheduleFolder(root, url);
    const stats = { totalPrograms: 2, totalChannels: 1 };
    try {
        expect(folder).toBe(join(root, 'epg', 'super-sports-pak'));
        await saveSchedule(root, url, { json: '{}', xml: '<tv/>' }, stats);
        const versions = await readdir(folder);
        expect(versions).toHaveLength(1);
        const dir = join(folder, versions[0]);
        expect(
            JSON.parse(await readFile(join(dir, 'metadata.json'), 'utf8'))
        ).toMatchObject(stats);
        await expect(
            saveSchedule(
                root,
                url,
                { json: 'new', xml: undefined as unknown as string },
                stats
            )
        ).rejects.toThrow();
        expect(await readdir(folder)).toEqual(versions);
        expect(await readFile(join(dir, 'schedule.json'), 'utf8')).toBe('{}');
        expect(await readFile(join(dir, 'guide.xml'), 'utf8')).toBe('<tv/>');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

it('keeps remote path segments out of custom directory names', () => {
    expect(
        scheduleFolder('profile', 'https://example.org/../../CON?key=secret')
    ).toMatch(/feed-[a-f0-9]{24}$/);
});
