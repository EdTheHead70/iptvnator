import { OverlayOcrRunner } from './overlay-ocr-runner';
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

    it('keeps a low-confidence four-digit year from a title overlay', async () => {
        const worker = {
            recognize: jest.fn().mockResolvedValue({
                data: {
                    blocks: [{ paragraphs: [{ lines: [{ words: [
                        { text: 'FURIOUS', confidence: 45, bbox: { y0: 0, y1: 1 } },
                        { text: '(2026)', confidence: 35, bbox: { y0: 0, y1: 1 } },
                    ] }] }] }],
                },
            }),
            setParameters: jest.fn().mockResolvedValue(undefined),
            terminate: jest.fn(),
        };
        jest.mocked(createWorker).mockResolvedValue(worker as never);
        const runner = new OverlayOcrRunner(60);
        try {
            await expect(runner.recognize({ width: 3, height: 3, data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0]) }))
                .resolves.toEqual([
                    { text: '(2026)', confidence: 35, y0: 0, y1: 1 },
                ]);
        } finally {
            await runner.dispose();
        }
    });
});
