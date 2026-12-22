import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isSuperSportsPak } from '@iptvnator/shared/interfaces';

export interface ScheduleSnapshot {
    json: string;
    xml: string;
    replacements?: ReadonlyMap<string, string>;
}

export function scheduleFolder(root: string, url: string): string {
    const name = isSuperSportsPak(url)
        ? 'super-sports-pak'
        : 'feed-' + createHash('sha256').update(url).digest('hex').slice(0, 24);
    return join(root, 'epg', name);
}

export async function saveSchedule(
    root: string,
    url: string,
    snapshot: ScheduleSnapshot,
    stats: { totalChannels: number; totalPrograms: number }
) {
    const folder = scheduleFolder(root, url);
    const pending = join(folder, '.pending-' + randomUUID());
    const now = new Date();
    const version =
        now.toISOString().replace(/[:.]/g, '-') + '-' + randomUUID();
    await mkdir(pending, { recursive: true });
    try {
        await writeFile(join(pending, 'schedule.json'), snapshot.json);
        await writeFile(join(pending, 'guide.xml'), snapshot.xml);
        await writeFile(
            join(pending, 'metadata.json'),
            JSON.stringify({ updatedAt: now.toISOString(), ...stats }, null, 2)
        );
        // Publish a complete directory in a single rename, also on Windows.
        await rename(pending, join(folder, version));
    } catch (error) {
        await rm(pending, { recursive: true, force: true });
        throw error;
    }
    const versions = (await readdir(folder))
        .filter((name) =>
            /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9-]{36}$/.test(name)
        )
        .sort()
        .reverse();
    for (const old of versions.slice(2)) {
        if (old !== version)
            await rm(join(folder, old), { recursive: true, force: true });
    }
}
