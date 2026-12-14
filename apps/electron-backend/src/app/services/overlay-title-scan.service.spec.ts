import { OverlayTitleScanService } from './overlay-title-scan.service';
import { SyntheticEpgWriter } from './synthetic-epg-writer';

describe('OverlayTitleScanService', () => {
    it('retries a blank read and writes the recovered title', async () => {
        const frames = { read: jest.fn().mockResolvedValue({}) };
        const text = { read: jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce('Recovered') };
        const writer = new SyntheticEpgWriter(jest.fn().mockResolvedValue(undefined));
        const service = new OverlayTitleScanService(frames, text, writer);
        await expect(service.scan([{ channelKey: 'demo', displayName: 'Demo', streamUrl: 'https://example.test/live' }], new AbortController().signal)).resolves.toBe(1);
        expect(text.read).toHaveBeenCalledTimes(2);
    });

    it('stops before the next channel when cancellation is requested', async () => {
        const controller = new AbortController();
        const frames = { read: jest.fn().mockImplementation(async () => {
            controller.abort();
            return {};
        }) };
        const text = { read: jest.fn().mockResolvedValue('Title') };
        const writer = new SyntheticEpgWriter(jest.fn().mockResolvedValue(undefined));
        const service = new OverlayTitleScanService(frames, text, writer);

        await expect(service.scan([
            { channelKey: 'one', displayName: 'One', streamUrl: 'https://example.test/one' },
            { channelKey: 'two', displayName: 'Two', streamUrl: 'https://example.test/two' },
        ], controller.signal)).resolves.toBe(1);
        expect(frames.read).toHaveBeenCalledTimes(1);
    });
});
