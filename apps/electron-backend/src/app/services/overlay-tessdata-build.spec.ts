import { execFileSync } from 'node:child_process';
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

it.each(['file', 'directory'])(
    'copies a trained-data source supplied as a %s',
    (kind) => {
        const root = mkdtempSync(join(tmpdir(), 'example-tessdata-'));
        try {
            const data = Buffer.from('synthetic trained-data fixture');
            const source =
                kind === 'file'
                    ? join(root, 'example.traineddata')
                    : join(root, 'source');
            if (kind === 'directory') mkdirSync(source);
            writeFileSync(
                kind === 'file' ? source : join(source, 'eng.traineddata'),
                data
            );
            execFileSync(
                process.execPath,
                [resolve('apps/electron-backend/build-tessdata.js')],
                {
                    cwd: root,
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        IPTVNATOR_TESSDATA_SRC: source,
                    },
                }
            );
            expect(
                readFileSync(
                    join(
                        root,
                        'dist/apps/electron-backend/tessdata/eng.traineddata'
                    )
                )
            ).toEqual(data);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
);
