import type { Worker } from 'tesseract.js';
import { readOverlayPng } from './overlay-ocr-read';

it('keeps recognized text and other warnings when a fragment is too narrow', async () => {
    const recognize = jest.fn().mockResolvedValue({
        data: {
            text: 'Sample',
            debug: 'Image too small to scale!! (2x36 vs min width of 3)\nLine cannot be recognized!!\nOther diagnostic',
        },
    });
    const warn = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
    try {
        const png = Buffer.alloc(0);
        const data = await readOverlayPng(
            { recognize } as unknown as Worker,
            png,
            true
        );
        expect(data.text).toBe('Sample');
        expect(recognize).toHaveBeenCalledWith(
            png,
            {},
            { blocks: true, text: true, debug: true }
        );
        expect(warn).toHaveBeenCalledWith(
            '[title-capture] OCR:',
            'Other diagnostic'
        );
    } finally {
        warn.mockRestore();
    }
});
