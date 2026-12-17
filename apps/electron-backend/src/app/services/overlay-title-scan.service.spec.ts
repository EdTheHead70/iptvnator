import { moveYearToEnd, OverlayTitleScanService } from './overlay-title-scan.service';
import { SyntheticEpgWriter } from './synthetic-epg-writer';

describe('OverlayTitleScanService', () => {
    it('leaves bare numbers in position when moving release dates', () => {
        expect(moveYearToEnd('2049 Sample (1998) Story')).toBe('2049 Sample Story (1998)');
        expect(moveYearToEnd('1917')).toBe('1917');
    });

    it('moves a broadcast year to the end of the title', () => {
        expect(moveYearToEnd('A SENSE (2026) SENSIBILITY')).toBe(
            'A SENSE SENSIBILITY (2026)'
        );
    });

    it('retries a blank read and writes the recovered title', async () => {
        const frames = { read: jest.fn().mockResolvedValue({}) };
        const text = { read: jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce('Recovered') };
        const writer = new SyntheticEpgWriter(jest.fn().mockResolvedValue(undefined));
        const service = new OverlayTitleScanService(frames, text, writer);
        await expect(service.scan([{ channelKey: 'demo', displayName: 'Demo', streamUrl: 'https://example.test/live' }], new AbortController().signal)).resolves.toBe(1);
        expect(text.read).toHaveBeenCalledTimes(2);
    });

    it('discards a frame cancelled during capture and stops before the next channel', async () => {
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
        ], controller.signal)).resolves.toBe(0);
        expect(text.read).not.toHaveBeenCalled();
        expect(frames.read).toHaveBeenCalledTimes(1);
    });
});
