import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import { pathToFileURL } from 'url';
import { gzipSync } from 'zlib';

const requestWithValidatedRedirects = jest.fn();
jest.mock('@iptvnator/shared/interfaces', () => ({
    ...jest.requireActual('@iptvnator/shared/interfaces'),
    isSuperSportsPak: (url: string) => url.startsWith('https://schedule.example.test/ssp'),
}));

jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: (...args: unknown[]) =>
        requestWithValidatedRedirects(...args),
}));
jest.mock('../util/secure-https', () => ({
    createPlaylistAgentFactory: () => ({}),
}));
jest.mock('../events/url-safety', () => ({
    isPrivateNetworkUrlAccessAllowed: () => false,
}));
jest.mock('../util/epg-logger', () => ({
    epgLogger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { scheduleProfile, scheduleReference } from './json-schedule-profile';
import { openEpgSourceStream } from './epg-source-stream';

const LOCAL = { allowLocalFile: true };

const xmltv =
    '<?xml version="1.0" encoding="utf-8"?><tv><channel id="c1">' +
    '<display-name>One</display-name></channel></tv>';

async function readAll(stream: Readable): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8');
}

describe('openEpgSourceStream', () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'iptvnator-epg-source-'));
        requestWithValidatedRedirects.mockReset();
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('reads a plain XML file from an absolute path', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('gunzips a .xml.gz file', async () => {
        const file = join(dir, 'guide.xml.gz');
        writeFileSync(file, gzipSync(xmltv));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('detects gzip by signature when the extension is missing', async () => {
        const file = join(dir, 'guide');
        writeFileSync(file, gzipSync(xmltv));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('accepts a file: URL with percent-encoded characters', async () => {
        const file = join(dir, 'guide v2.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(pathToFileURL(file).href, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('tolerates surrounding whitespace in the stored value', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(`  ${file}  `, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('reports a missing file with its path instead of an ENOENT code', async () => {
        const file = join(dir, 'missing.xml');

        await expect(openEpgSourceStream(file, LOCAL)).rejects.toThrow(
            `EPG file not found: ${file}`
        );
    });

    it('refuses a directory', async () => {
        const folder = join(dir, 'epg');
        mkdirSync(folder);

        await expect(openEpgSourceStream(folder, LOCAL)).rejects.toThrow(
            `EPG source is not a file: ${folder}`
        );
    });

    it('fails a truncated gzip file instead of parsing it as XML', async () => {
        const file = join(dir, 'guide.xml.gz');
        writeFileSync(file, gzipSync(xmltv).subarray(0, 20));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).rejects.toThrow();
    });

    it('routes remote links through the validated HTTP client', async () => {
        requestWithValidatedRedirects.mockResolvedValue({
            config: { url: 'https://epg.example.org/guide.xml' },
            data: Readable.from([Buffer.from(xmltv)]),
            headers: {},
            status: 200,
        });

        const stream = await openEpgSourceStream(
            'https://epg.example.org/guide.xml',
            { trustedPrivateNetworkEpgUrls: [] }
        );

        await expect(readAll(stream)).resolves.toBe(xmltv);
        expect(requestWithValidatedRedirects).toHaveBeenCalledWith(
            'https://epg.example.org/guide.xml',
            expect.objectContaining({ responseType: 'stream' }),
            { allowPrivateNetworks: false }
        );
    });

    it('refuses a local file the main process did not authorize', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(openEpgSourceStream(file)).rejects.toThrow(
            'Local EPG file was not authorized'
        );
        await expect(
            openEpgSourceStream(file, {
                allowLocalFile: 'yes' as unknown as boolean,
            })
        ).rejects.toThrow('Local EPG file was not authorized');
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('never reads a relative path from disk', async () => {
        await expect(openEpgSourceStream('guide.xml')).rejects.toThrow();
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(1);
    });
});

describe('Super Sports Pak schedule import', () => {
    async function fetchSchedule(
        schedule: unknown,
        providers = '#ssp-providers=Rogers',
        capture?: Parameters<typeof openEpgSourceStream>[2]
    ) {
        const url =
            'https://schedule.example.test/ssp';
        requestWithValidatedRedirects.mockResolvedValue({
            config: { url },
            data: Readable.from([gzipSync(JSON.stringify({ schedule }))]),
            headers: { 'content-encoding': 'gzip' },
            status: 200,
        });
        return readAll(await openEpgSourceStream(url + providers, {}, capture));
    }

    it('splits paired codes, deduplicates SD and HD and migrates only equal schedules', async () => {
        const event = {
            sta_tim_et: '2026-01-01T19:00:00',
            awa: 'Sample',
            cog_hd_ch: '105/4105',
            eas_sd_ch: '105',
            eas_hd_ch: '105',
            tel_hd_ch: '201',
            rog_ott_sdh_ch: '107',
            rog_atl_hd_ch: '108',
        };
        const capture = jest.fn();
        const xml = await fetchSchedule(
            [
                event,
                {
                    ...event,
                    sta_tim_et: '2026-01-02T19:00:00',
                    rog_atl_hd_ch: 'N/A',
                },
            ],
            '',
            capture
        );
        expect(xml.match(/<channel /g)).toHaveLength(4);
        expect(xml.match(/<programme /g)).toHaveLength(8);
        for (const id of [
            'eastlink.105',
            'cogeco.105',
            'cogeco.4105',
            'telus.201',
        ])
            expect(xml).toContain('ssp.' + id);
        expect(xml).not.toContain('ssp.ottawa');
        expect(capture.mock.calls[0][0].replacements).toEqual(
            new Map([['ssp.ottawa.107', 'ssp.eastlink.105']])
        );
        const selected = await fetchSchedule([event], '#ssp-providers=Telus');
        expect(selected.match(/<channel /g)).toHaveLength(1);
        expect(selected).toContain('ssp.telus.201');
        expect(
            requestWithValidatedRedirects.mock.calls.at(-1)?.[0]
        ).not.toContain('#');
    });

    it('maps regional feeds, deduplicates listings and caps estimates at the next event', async () => {
        const event = {
            sta_tim_et: '2026-01-01T19:00:00',
            awa: 'A & B',
            hom: '<C>',
            spo: 'Sport',
            rog_gta_swo_hd_ch_nam: 'HD1',
            rog_ott_sdh_ch: '101',
            rog_atl_hd_ch: 'NA',
            rog_gta_swo_sd_ch_nam: 'N/A',
        };
        const xml = await fetchSchedule([
            event,
            event,
            {
                ...event,
                sta_tim_et: '2026-01-01T20:00:00',
                hom: '',
            },
        ]);
        expect(xml.match(/<channel /g)).toHaveLength(2);
        expect(xml.match(/<programme /g)).toHaveLength(4);
        expect(xml).toContain('Super Sports Pak GTA/SWO HD HD1');
        expect(xml).toContain('ssp.ottawa.101');
        expect(xml).toContain(
            'start="20260102000000 +0000" stop="20260102010000 +0000"'
        );
        expect(xml).toContain('<title>A &amp; B at &lt;C&gt;</title>');
        expect(xml).toContain('<title>A &amp; B</title>');
    });

    it('applies Eastern daylight time and leaves gaps between distant events', async () => {
        const xml = await fetchSchedule([
            {
                sta_tim_et: '2026-07-01T12:00:00',
                awa: 'Exhibition',
                rog_atl_hd_ch: '102',
            },
        ]);
        expect(xml).toContain(
            'start="20260701160000 +0000" stop="20260701190000 +0000"'
        );
    });

    it('rejects unusable responses before publishing a replacement guide', async () => {
        await expect(fetchSchedule(null)).rejects.toThrow(
            'Missing JSON schedule'
        );
        await expect(fetchSchedule([{}, null])).rejects.toThrow(
            'No usable schedule listings'
        );
    });
});

describe('reusable JSON EPG profiles', () => {
    it('keeps mapping local, reads nested paths and respects explicit end times', async () => {
        const url = 'https://example.org/events?region=south';
        const ref = scheduleReference(
            url,
            scheduleProfile.parse({
                id: 'sample',
                rows: 'data.games',
                timezone: 'UTC',
                start: 'when.start',
                end: 'when.end',
                title: ['name'],
                description: 'notes',
                channels: [
                    { id: 'local', label: 'Local', field: 'network.number' },
                ],
            })
        );
        const data = {
            data: {
                games: [
                    {
                        name: 'Final',
                        notes: 'Live',
                        network: { number: 7 },
                        when: {
                            start: '2026-07-02T10:00:00-04:00',
                            end: '2026-07-02T14:45:00Z',
                        },
                    },
                ],
            },
        };
        requestWithValidatedRedirects.mockReset().mockResolvedValue({
            config: { url },
            data: Readable.from([JSON.stringify(data)]),
            headers: {},
            status: 200,
        });
        const xml = await readAll(await openEpgSourceStream(ref));
        expect(requestWithValidatedRedirects.mock.calls[0][0]).toBe(url);
        expect(xml).toContain(
            'channel="sample.local.7" start="20260702140000 +0000" stop="20260702144500 +0000"'
        );
        expect(xml).toContain('<title>Final</title><desc>Live</desc>');
    });

    it('rejects broken mappings before sending the request', async () => {
        requestWithValidatedRedirects.mockReset();
        await expect(
            openEpgSourceStream(
                'https://example.org/feed#iptvnator-json-v1=%7B%7D'
            )
        ).rejects.toThrow('Invalid JSON schedule mapping');
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });
});
