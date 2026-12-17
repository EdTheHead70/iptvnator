import { PNG } from 'pngjs';
import type { Worker } from 'tesseract.js';
import { readDottedInitials } from './overlay-ocr-initials';

function sample(withDots: boolean) {
    const image = new PNG({ width: 130, height: 72 });
    image.data.fill(0);
    function mark(x: number, y: number, width: number, height: number) {
        for (let row = y; row < y + height; row++) {
            const start = 4 * (row * image.width + x);
            image.data.fill(255, start, start + 4 * width);
        }
    }
    for (const x of [26, 48, 70]) mark(x, 17, 12, 20);
    if (withDots) {
        for (const x of [41, 63]) mark(x, 33, 4, 4);
    }
    return PNG.sync.write(image);
}

describe('Dotted initials', () => {
    function workerWithReads(first: string, second: string) {
        return {
            setParameters: jest.fn(),
            recognize: jest
                .fn()
                .mockResolvedValueOnce({
                    data: { text: first, confidence: 89 },
                })
                .mockResolvedValueOnce({
                    data: { text: second, confidence: 94 },
                }),
        };
    }

    it('restores dots from the original crop and preserves the letter bounds', async () => {
        const worker = workerWithReads('XYZ', 'XYZ');
        await expect(
            readDottedInitials(worker as unknown as Worker, sample(true), 50)
        ).resolves.toEqual({ text: 'X.Y.Z', confidence: 89, y0: 17, y1: 37 });
        expect(worker.setParameters).toHaveBeenLastCalledWith(
            expect.objectContaining({
                tessedit_char_whitelist: '',
            })
        );
    });

    it('does not insert dots into an ordinary word', async () => {
        const worker = workerWithReads('XYZ', 'XYZ');
        await expect(
            readDottedInitials(worker as unknown as Worker, sample(false), 50)
        ).resolves.toBeUndefined();
        expect(worker.recognize).not.toHaveBeenCalled();
    });

    it.each([
        ['XYZ', 'XYB'],
        ['XY', 'XY'],
    ])('rejects inconsistent letters or counts', async (a, b) => {
        const worker = workerWithReads(a, b);
        await expect(
            readDottedInitials(worker as unknown as Worker, sample(true), 50)
        ).resolves.toBeUndefined();
    });
});
