import { createReadStream } from 'node:fs';
import { readFile, rename, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isSuperSportsPak } from '@iptvnator/shared/interfaces';
import { parseArgs } from 'node:util';
import { scheduleXmltv } from '../../apps/electron-backend/src/app/workers/json-schedule';
import {
    superSportsPakProfile,
    sportsPakImportProfile,
    scheduleProfile,
    scheduleReference,
} from '../../apps/electron-backend/src/app/workers/json-schedule-profile';

async function main() {
    const { values } = parseArgs({
        args: process.argv.slice(2).filter((arg) => arg !== '--'),
        options: {
            profile: { type: 'string' },
            input: { type: 'string' },
            output: { type: 'string' },
            url: { type: 'string' },
            template: { type: 'boolean' },
        },
    });
    if (values.template) {
        console.log(JSON.stringify(superSportsPakProfile, null, 2));
        return;
    }
    if (!values.profile || (!values.input && !values.url)) {
        throw new Error(
            'Usage: pnpm epg:json --profile ssp|profile.json --input schedule.json --output guide.xml OR --url <public-feed-url>'
        );
    }
    const profile =
        values.profile === 'ssp'
            ? sportsPakImportProfile(['Eastlink', 'Cogeco', 'Telus'])
            : scheduleProfile.parse(
                  JSON.parse(await readFile(values.profile, 'utf8'))
              );
    if (values.input) {
        if (!values.output || !values.output.endsWith('.xml'))
            throw new Error('Choose an .xml output file');
        const output = resolve(values.output);
        if (
            [values.input, values.profile].some(
                (path) => path && resolve(path) === output
            )
        )
            throw new Error('Choose a separate output file');
        const stream = await scheduleXmltv(
            createReadStream(values.input),
            profile
        );
        const temp = output + '.' + process.pid + '.tmp';
        try {
            await writeFile(temp, stream, { flag: 'wx' });
            await rename(temp, output);
        } finally {
            await rm(temp, { force: true });
        }
        console.log('Saved', output);
    }
    if (values.url) {
        if (values.profile === 'ssp') {
            if (!isSuperSportsPak(values.url)) {
                throw new Error('Use the Super Sports Pak schedule endpoint for the ssp preset');
            }
            console.log(values.url.split('#')[0]);
        } else {
            console.log(scheduleReference(values.url, profile));
        }
    }
}
main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
