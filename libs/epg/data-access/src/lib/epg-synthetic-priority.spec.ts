import { firstValueFrom, of } from 'rxjs';
import {
    SYNTHETIC_EPG_SOURCE_URL,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';
import { EpgCurrentProgramsLookup } from './epg-current-programs.lookup';
import { EpgSingleProgramLookup } from './epg-single-program.lookup';
import type { EpgLookupContext } from './epg-lookup-context';
import type { EpgScopedBatchLookup } from './epg-scoped-batch.lookup';

it.each([true, false])(
    'prefers a real global guide over synthetic data with batch support %s',
    async (batch) => {
        const real = { title: 'Example Guide' } as EpgProgram;
        const generated = { title: 'Example Capture' } as EpgProgram;
        const query = jest.fn((_ids, sources) =>
            of(
                new Map([
                    [
                        'example',
                        sources.includes(SYNTHETIC_EPG_SOURCE_URL)
                            ? generated
                            : real,
                    ],
                ])
            )
        );
        const single = {
            scoped: jest.fn((_id, sources) =>
                of(
                    sources.includes(SYNTHETIC_EPG_SOURCE_URL)
                        ? generated
                        : real
                )
            ),
        };
        const context = {
            bridge: {
                supportsProgramLookup: true,
                supportsCurrentProgramBatch: batch,
            },
            globalSourceUrls: () => ['https://guide.example/global.xml'],
            guard: () => (source: unknown) => source,
        } as unknown as EpgLookupContext;
        const lookup = new EpgCurrentProgramsLookup(
            context,
            single as unknown as EpgSingleProgramLookup,
            { forChannels: query } as unknown as EpgScopedBatchLookup
        );
        const result = await firstValueFrom(
            lookup.forChannels(['example'], {
                sourceUrls: [SYNTHETIC_EPG_SOURCE_URL],
            })
        );
        expect(result.get('example')).toBe(real);
        if (batch)
            expect(query).toHaveBeenCalledWith(
                ['example'],
                ['https://guide.example/global.xml'],
                []
            );
        else
            expect(single.scoped).toHaveBeenCalledWith(
                'example',
                ['https://guide.example/global.xml'],
                []
            );
    }
);

it('uses generated entries only after the real scope has no current programme', async () => {
    const generated = { title: 'Example Capture' } as EpgProgram;
    const query = jest.fn((_ids, sources) =>
        of(
            new Map([
                [
                    'example',
                    sources.includes(SYNTHETIC_EPG_SOURCE_URL)
                        ? generated
                        : null,
                ],
            ])
        )
    );
    const context = {
        bridge: {
            supportsProgramLookup: true,
            supportsCurrentProgramBatch: true,
        },
        globalSourceUrls: () => ['https://guide.example/global.xml'],
    } as unknown as EpgLookupContext;
    const lookup = new EpgCurrentProgramsLookup(
        context,
        {} as EpgSingleProgramLookup,
        { forChannels: query } as unknown as EpgScopedBatchLookup
    );
    const result = await firstValueFrom(
        lookup.forChannels(['example'], {
            sourceUrls: [
                'https://guide.example/playlist.xml',
                SYNTHETIC_EPG_SOURCE_URL,
            ],
        })
    );
    expect(result.get('example')).toBe(generated);
    expect(query).toHaveBeenNthCalledWith(
        1,
        ['example'],
        ['https://guide.example/playlist.xml'],
        ['https://guide.example/global.xml']
    );
    expect(query).toHaveBeenNthCalledWith(
        2,
        ['example'],
        [SYNTHETIC_EPG_SOURCE_URL],
        []
    );
});
