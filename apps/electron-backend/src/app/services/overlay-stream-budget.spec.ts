import {
    OverlayStreamBudget,
    streamLimitMessage,
} from './overlay-stream-budget';
import { playingFrames } from './overlay-playing-frame';

describe('title capture stream budget', () => {
    const url = 'https://example.test/live';
    let budget: OverlayStreamBudget;

    beforeEach(() => {
        budget = new OverlayStreamBudget();
    });

    it('defaults to one and releases the connection after playback stops', async () => {
        const work = jest.fn().mockResolvedValue('done');
        budget.playback('a', { url });
        for (const limit of [undefined, 0, -1, 1.5, 1]) {
            await expect(
                budget.run(limit, url, new AbortController(), work)
            ).rejects.toThrow(streamLimitMessage);
        }
        expect(work).not.toHaveBeenCalled();
        budget.playback('a');
        await expect(
            budget.run(1, undefined, new AbortController(), work)
        ).resolves.toBe('done');
    });

    it('reserves only one stream for a scan and interrupts it when playback takes the last slot', async () => {
        const controller = new AbortController();
        budget.playback('a', { url });
        await budget.run(2, undefined, controller, async () => {
            budget.playback('a', { url });
            expect(controller.signal.aborted).toBe(false);
            await expect(
                budget.run(3, url, new AbortController(), async () => 1)
            ).rejects.toThrow('running');
            budget.playback('b', { url });
            expect(controller.signal.aborted).toBe(true);
        });
        expect(budget.signal).toBeUndefined();
    });

    it('only shares a decoded frame with a matching single channel and cancels on channel change', async () => {
        const frame = jest.fn();
        budget.playback('a', { url, frame });
        for (const target of [undefined, url + '/other']) {
            await expect(
                budget.run(1, target, new AbortController(), async () => 1)
            ).rejects.toThrow(streamLimitMessage);
        }
        await budget.run(1, url, new AbortController(), async () => {
            expect(budget.reuse).toBe(frame);
            budget.playback('a', { url, frame });
            expect(budget.signal?.aborted).toBe(false);
            budget.playback('a', { url: url + '/other' });
            expect(budget.signal?.aborted).toBe(true);
        });
    });

    it('uses the full decoded frame for preview and samples only the requested band for OCR', async () => {
        const data = new Uint8ClampedArray(8 * 4 * 4);
        data.fill(255, 16, 32);
        const source = { width: 8, height: 4, data };
        const read = jest.fn().mockResolvedValue(source);
        const profile = {
            crop: { xFrac: 0.5, yFrac: 0, wFrac: 0.5, hFrac: 1 },
            scale: 2,
            stability: { grabs: 2, grabDelayMs: 0 },
        };
        expect(await playingFrames(read, profile, true)).toEqual([source]);
        const result = await playingFrames(read, profile, false);
        expect(result).toHaveLength(2);
        expect(result[0].width).toBe(8);
        expect(result[0].data[0]).toBe(255);
        expect(result[0].data[64]).toBe(0);
        expect(read).toHaveBeenCalledTimes(3);
    });
});
