import { OverlayTitleScanner } from './overlay-title-scanner.service';
import { openCaptureWindow, requestFrames } from './overlay-capture-window';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import { LOWER_LEFT_BAND_PROFILE } from '@iptvnator/playback/overlay-title';

jest.mock('./overlay-capture-window');
jest.mock('./overlay-ocr-runner', () => ({
    OverlayOcrRunner: jest.fn(),
    grayFrameToPng: () => Buffer.from('synthetic-preview'),
}));

describe('OverlayTitleScanner Test read retries', () => {
    const channel = {
        channelKey: 'example-cinema',
        displayName: 'Example Cinema',
        streamUrl: 'https://stream.example/live.m3u8',
    };
    const title = [
        { text: 'Example', confidence: 99, y0: 0, y1: 40 },
        { text: 'Film', confidence: 99, y0: 0, y1: 40 },
    ];
    let recognize: jest.Mock;
    let destroy: jest.Mock;
    let openDatabase: jest.Mock;
    let scanner: OverlayTitleScanner;
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        destroy = jest.fn();
        recognize = jest.fn();
        openDatabase = jest.fn();
        jest.mocked(openCaptureWindow).mockResolvedValue({
            webContents: {},
            destroy,
        } as never);
        jest.mocked(requestFrames).mockResolvedValue(
            Array.from({ length: 3 }, () => ({
                data: new Uint8ClampedArray(16).fill(255),
                width: 2,
                height: 2,
            }))
        );
        scanner = new OverlayTitleScanner(
            openDatabase,
            { recognize } as unknown as OverlayOcrRunner,
            LOWER_LEFT_BAND_PROFILE,
            () => ({ recognize, dispose: jest.fn().mockResolvedValue(undefined) } as unknown as OverlayOcrRunner)
        );
    });
    afterEach(() => jest.useRealTimers());

    it('retries empty readings with fresh frames after a delay and returns the first stable title', async () => {
        recognize.mockResolvedValue(title);
        for (let i = 0; i < 3; i++) recognize.mockResolvedValueOnce([]);
        const pending = scanner.testRead(channel, LOWER_LEFT_BAND_PROFILE);
        await jest.advanceTimersByTimeAsync(0);
        expect(requestFrames).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1999);
        expect(requestFrames).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        await expect(pending).resolves.toMatchObject({ title: 'Example Film' });
        expect(requestFrames).toHaveBeenCalledTimes(2);
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(openDatabase).not.toHaveBeenCalled();
    });

    it('stops after three unsuccessful attempts and returns an empty result', async () => {
        recognize.mockResolvedValue([]);
        const pending = scanner.testRead(channel, LOWER_LEFT_BAND_PROFILE);
        await jest.runAllTimersAsync();
        await expect(pending).resolves.toMatchObject({ title: null });
        expect(requestFrames).toHaveBeenCalledTimes(3);
        expect(recognize).toHaveBeenCalledTimes(9);
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(openDatabase).not.toHaveBeenCalled();
    });

    it('does not retry a successful first attempt or an unavailable stream', async () => {
        recognize.mockResolvedValue(title);
        await expect(
            scanner.testRead(channel, LOWER_LEFT_BAND_PROFILE)
        ).resolves.toMatchObject({ title: 'Example Film' });
        expect(requestFrames).toHaveBeenCalledTimes(1);
        jest.mocked(requestFrames).mockResolvedValueOnce('open-failed');
        await expect(
            scanner.testRead(channel, LOWER_LEFT_BAND_PROFILE)
        ).rejects.toThrow('stream could not be opened');
        expect(requestFrames).toHaveBeenCalledTimes(2);
        expect(destroy).toHaveBeenCalledTimes(2);
    });
});
