import { createOverlayTitleScanService } from './overlay-title-scan-runtime';
import { captureFrames } from './overlay-capture-window';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import { epgWorkerService } from '../events/epg-worker.service';

jest.mock('./overlay-capture-window', () => ({
    captureFrames: jest.fn(),
}));
jest.mock('../events/epg-worker.service', () => ({
    epgWorkerService: { writeSyntheticPrograms: jest.fn() },
}));
jest.mock('electron', () => ({ app: {} }));

describe('desktop title capture', () => {
    afterEach(() => jest.restoreAllMocks());

    it('does not retry a failed connection as blank OCR', async () => {
        const channel = { channelKey: 'demo', displayName: 'Sample', streamUrl: 'https://example.test/live' };
        jest.mocked(captureFrames).mockClear().mockResolvedValue('open-failed');
        const service = await createOverlayTitleScanService();
        await expect(service.readTitle(channel, new AbortController().signal)).resolves.toBeUndefined();
        expect(captureFrames).toHaveBeenCalledTimes(1);
    });

    it('writes the same title through Test read and Scan now despite a missing date', async () => {
        const channel = { channelKey: 'demo', displayName: 'Sample', streamUrl: 'https://example.test/live' };
        const signal = new AbortController().signal;
        const frame = { width: 8, height: 8, data: new Uint8ClampedArray(256) };
        jest.mocked(captureFrames).mockResolvedValue([frame, frame, frame]);
        const recognize = jest.spyOn(OverlayOcrRunner.prototype, 'recognize');
        const word = (text: string) => ({ text, confidence: 90, y0: 1, y1: 5 });
        for (let batch = 0; batch < 2; batch++) {
            recognize.mockResolvedValueOnce([word('Sample')])
                .mockResolvedValueOnce([word('Sample'), word('(1998)')])
                .mockResolvedValueOnce([word('Sample'), word('(1998)')]);
        }
        const service = await createOverlayTitleScanService();
        const title = await service.readTitle(channel, signal);
        expect(title).toBe('Sample (1998)');
        if (title) await service.persistTitle(channel, title, 1);
        await expect(service.scan([channel], signal, undefined, 1)).resolves.toBe(1);
        expect(epgWorkerService.writeSyntheticPrograms).toHaveBeenCalledTimes(2);
        for (const [, programs] of jest.mocked(epgWorkerService.writeSyntheticPrograms).mock.calls) {
            expect(programs).toEqual([expect.objectContaining({ channel: 'demo', title: 'Sample (1998)' })]);
        }
    });
});
