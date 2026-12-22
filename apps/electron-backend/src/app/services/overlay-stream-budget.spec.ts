import {
    OverlayStreamBudget,
    streamLimitMessage,
} from './overlay-stream-budget';
import { playingFrames } from './overlay-playing-frame';

describe('title capture stream budget', () => {
    const url = 'https://example.test/live';
    let budget: OverlayStreamBudget;

    afterEach(() => {
        jest.useRealTimers();
    });

    beforeEach(() => {
        budget = new OverlayStreamBudget();
    });

    it('preempts a test when playback starts and prevents another test using its slot', async () => {
        const pending = budget.probe(
            1,
            (signal) =>
                new Promise<number>((resolve) => {
                    signal.addEventListener('abort', () => resolve(404));
                })
        );
        const next = jest.fn().mockResolvedValue(200);
        const queued = budget.probe(1, next);
        expect(next).not.toHaveBeenCalled();
        budget.playback('player', { url });
        await expect(pending).resolves.toBeUndefined();
        await expect(queued).resolves.toBeUndefined();
        expect(next).not.toHaveBeenCalled();
        await expect(budget.probe(2, next)).resolves.toBe(200);
    });

    it('drains capture before testing and blocks capture between probes even with spare slots', async () => {
        const controller = new AbortController();
        const capture = budget.run(4, undefined, controller, async () => {
            await expect(
                budget.probe(4, async () => 200)
            ).resolves.toBeUndefined();
        });
        const started = budget.beginTest('batch');
        expect(controller.signal.aborted).toBe(true);
        await Promise.all([capture, started]);
        expect(budget.signal).toBeUndefined();
        expect(await budget.probe(4, async () => 200)).toBe(200);
        const scan = () =>
            budget.run(4, url, new AbortController(), async () => 1);
        await expect(scan()).rejects.toThrow('testing');
        await budget.beginTest('retest');
        budget.endTest('batch');
        await expect(scan()).rejects.toThrow('testing');
        budget.endTest('retest');
        await expect(scan()).resolves.toBe(1);
    });

    it('waits for the interrupted player to close and the provider to release its slot', async () => {
        jest.useFakeTimers();
        budget.playback('player', { url });
        const ready = jest.fn();
        const waiting = budget
            .waitForScanSlot('player', new AbortController().signal)
            .then(ready);
        await jest.advanceTimersByTimeAsync(1000);
        budget.playback('player');
        await jest.advanceTimersByTimeAsync(1999);
        expect(ready).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await waiting;
        expect(ready).toHaveBeenCalledTimes(1);
    });

    it('uses spare streams and waits for playback to release the last slot', async () => {
        jest.useFakeTimers();
        budget.playback('player', { url });
        await budget.beginTest('test');
        const stop = jest.fn();
        expect(await budget.prepareTest('test', 3, stop)).toBe(2);
        expect(stop).not.toHaveBeenCalled();
        const waiting = budget.prepareTest('test', 1, stop);
        expect(stop).toHaveBeenCalledWith('player');
        budget.playback('player');
        const ready = jest.fn();
        void waiting.then(ready);
        await jest.advanceTimersByTimeAsync(1999);
        expect(ready).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(await waiting).toBe(1);
        expect(await budget.probe(1, async () => 200)).toBe(200);
    });

    it('waits after interrupted capture and rechecks capacity before probing', async () => {
        jest.useFakeTimers();
        const capture = budget.run(
            1,
            undefined,
            new AbortController(),
            async () => 1
        );
        await Promise.all([capture, budget.beginTest('batch')]);
        const waiting = budget.prepareTest('batch', 1, jest.fn());
        await jest.advanceTimersByTimeAsync(1500);
        budget.playback('recording', { url, recording: true });
        await jest.advanceTimersByTimeAsync(500);
        expect(await waiting).toBe(0);
    });

    it('leaves recording sessions alone when all slots are in use', async () => {
        budget.playback('recording', { url, recording: true });
        await budget.beginTest('test');
        const stop = jest.fn();
        expect(await budget.prepareTest('test', 1, stop)).toBe(0);
        expect(stop).not.toHaveBeenCalled();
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
