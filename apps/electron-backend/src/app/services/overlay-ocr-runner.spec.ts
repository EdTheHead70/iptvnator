import { combineOverlayTitles, OverlayOcrRunner } from './overlay-ocr-runner';
import { PNG } from 'pngjs';
import type { Worker } from 'tesseract.js';
import { readOverlayYear, verifiedYear, vote } from './overlay-ocr-year';
import { existsSync } from 'node:fs';
import { createWorker } from 'tesseract.js';
jest.mock('electron', () => ({
    app: { getAppPath: () => '/tmp/example-app' },
}));
jest.mock('node:fs', () => ({ existsSync: jest.fn().mockReturnValue(false) }));
jest.mock('tesseract.js', () => ({ createWorker: jest.fn() }));

describe('OverlayOcrRunner initialization failure', () => {
    it('rejects a pending read when Tesseract reports an error without settling initialization', async () => {
        let errorHandler!: (error: unknown) => void;
        jest.mocked(createWorker).mockImplementation((_lang, _oem, options) => {
            const handler = options?.errorHandler;
            if (!handler)
                throw new Error('Missing synthetic worker error handler');
            errorHandler = handler;
            return new Promise(() => undefined);
        });
        const warning = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const runner = new OverlayOcrRunner(60);
        try {
            const pending = runner.recognize({
                width: 3,
                height: 3,
                data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0]),
            });
            const assertion = expect(pending).rejects.toThrow(
                'OCR initialization failed'
            );
            await Promise.resolve();
            await Promise.resolve();
            errorHandler(new Error('synthetic missing language data'));
            await assertion;
        } finally {
            await runner.dispose();
            warning.mockRestore();
        }
    });
    it('uses language data beside the compiled Electron entry without repeating dist', async () => {
        jest.mocked(existsSync).mockReturnValue(true);
        const worker = {
            recognize: jest.fn().mockResolvedValue({ data: { blocks: [] } }),
            setParameters: jest.fn().mockResolvedValue(undefined),
            terminate: jest.fn(),
        };
        jest.mocked(createWorker).mockResolvedValue(worker as never);
        const runner = new OverlayOcrRunner(60);
        try {
            await expect(
                runner.recognize({
                    width: 3,
                    height: 3,
                    data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0]),
                })
            ).resolves.toEqual([]);
            expect(createWorker).toHaveBeenLastCalledWith(
                'eng',
                1,
                expect.objectContaining({
                    langPath: '/tmp/example-app/tessdata',
                })
            );
        } finally {
            jest.mocked(existsSync).mockReturnValue(false);
            await runner.dispose();
        }
    });

    it('drops a year without a title', async () => {
        const worker = {
            recognize: jest.fn().mockResolvedValue({
                data: { blocks: [{ paragraphs: [{ lines: [{ words: [
                    { text: '(1998)', confidence: 95, bbox: { y0: 0, y1: 1 } },
                ] }] }] }] },
            }),
            setParameters: jest.fn(),
            terminate: jest.fn(),
        };
        jest.mocked(createWorker).mockResolvedValue(worker as never);
        const runner = new OverlayOcrRunner(60);
        try {
            await expect(runner.recognize({ width: 3, height: 3, data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0]) }))
                .resolves.toEqual([]);
        } finally {
            await runner.dispose();
        }
    });

    it('rechecks even unanimous years and resets digit mode between concurrent reads', async () => {
        const future = String(new Date().getFullYear() + 3);
        const bbox = { x0: 10, x1: 55, y0: 6, y1: 20 };
        const modes: string[] = [];
        let digits = false;
        const worker = {
            setParameters: jest.fn(({ tessedit_char_whitelist: whitelist }) => {
                if (whitelist !== undefined) {
                    digits = Boolean(whitelist);
                    modes.push(whitelist);
                }
            }),
            recognize: jest.fn(async () => {
                const lines = digits ? [[]] : [['Sample', '(' + future + ')'], ['Story']];
                return { data: { text: '1998', confidence: 92, blocks: [{ paragraphs: [{
                    lines: lines.map(line => ({ words: line.map(text => ({ text, confidence: 90, bbox })) })),
                }] }] } };
            }),
            terminate: jest.fn(),
        };
        jest.mocked(createWorker).mockResolvedValue(worker as never);
        const runner = new OverlayOcrRunner(60);
        const frame = { width: 80, height: 32, data: new Uint8Array(80 * 32).fill(255, 80) };
        try {
            const reads = await Promise.all([runner.recognize(frame), runner.recognize(frame)]);
            expect(modes).toEqual(['', '0123456789', '', '', '0123456789', '']);
            if (process.env.IPTVNATOR_OCR_FULL_SEARCH !== '1') {
                expect(worker.recognize).toHaveBeenCalledTimes(8);
            }
            for (const words of reads) {
                expect(words.map(word => word.text)).toEqual(['Sample', 'Story', '(1998)']);
                expect(words[2]).toMatchObject({ y0: 6, y1: 20 });
            }
        } finally {
            await runner.dispose();
        }
    });
});

describe('Overlay title consensus', () => {
    it.each([
        ['Sample 2049', 'Sample 2049', 'Sample 2049'],
        ['2012', '2012', '2012'],
        ['1917', '1917', '1917'],
        ['1998 Sample', '1998 Sample', '1998 Sample'],
        ['Sample (1998)', 'Sample', 'Sample'],
        ['(1998) 11', '(1998) 11', ''],
        ['Dr. Sample', 'Dr Sample', 'Dr. Sample'],
    ])('preserves title tokens and display punctuation in %s', async (first, second, expected) => {
        let pass = 0;
        const worker = {
            setParameters: jest.fn(),
            terminate: jest.fn(),
            recognize: jest.fn(async () => {
                const text = [first, second, '', '', '', ''][pass++] ?? '';
                const words = text.split(' ').map(token => ({
                    text: token, confidence: 95, bbox: { y0: 0, y1: 2 },
                }));
                return { data: { blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } };
            }),
        };
        jest.mocked(createWorker).mockResolvedValue(worker as never);
        const runner = new OverlayOcrRunner(60);
        try {
            const words = await runner.recognize({
                width: 3, height: 3, data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0]),
            });
            expect(words.map(word => word.text).join(' ')).toBe(expected);
        } finally {
            await runner.dispose();
        }
    });

    it('groups punctuation and spacing variants without changing the first display title', () => {
        expect(combineOverlayTitles(['Dr. Sample (1998)', 'dr   sample (1998)', 'Other']))
            .toBe('Dr. Sample (1998)');
        expect(combineOverlayTitles(['2012', '2012', 'Other'])).toBe('2012');
    });

    it('requires a unique winner even when two variants each meet the minimum', () => {
        expect(vote(['ALPHA', 'BETA', 'ALPHA', 'BETA', 'GAMMA', 'DELTA'], 2)).toBeUndefined();
    });

    it('clears the whitelist even when digit recognition throws', async () => {
        const worker = {
            setParameters: jest.fn(),
            recognize: jest.fn().mockRejectedValue(new Error('synthetic read failure')),
        };
        const frame = PNG.sync.write(new PNG({ width: 100, height: 40 }));
        await expect(readOverlayYear(worker as unknown as Worker, frame, []))
            .rejects.toThrow('synthetic read failure');
        expect(worker.setParameters).toHaveBeenLastCalledWith(expect.objectContaining({
            tessedit_char_whitelist: '',
        }));
    });

    it('requires corroborating digit reads and rejects implausible dates', () => {
        const next = String(new Date().getFullYear() + 1);
        const future = String(Number(next) + 1);
        const digit = { text: next, confidence: 91 };
        const bad = { ...digit, text: future };
        expect(verifiedYear([next, next], [])).toBeUndefined();
        expect(verifiedYear([next, next], [digit])).toEqual(digit);
        expect(verifiedYear([next, next], [{ ...digit, confidence: 20 }])).toBeUndefined();
        expect(verifiedYear(['1998', '1998'], [digit, digit])).toBeUndefined();
        expect(verifiedYear([future, future], [bad, bad])).toBeUndefined();
    });

    it('votes separately for dates on matching titles and rejects tied titles', () => {
        expect(combineOverlayTitles(['Sample (1998)', 'Sample', 'Sample (1998)'])).toBe('Sample (1998)');
        expect(combineOverlayTitles(['Sample (1998)', 'Sample', 'Other (1998)'])).toBe('Sample');
        expect(combineOverlayTitles(['Sample (1998)', 'Sample (1999)'])).toBe('Sample');
        expect(combineOverlayTitles(['Sample', 'Other'])).toBeUndefined();
        expect(combineOverlayTitles(['Sample', '', ''])).toBeUndefined();
        expect(combineOverlayTitles(['Sample'])).toBe('Sample');
    });
});
