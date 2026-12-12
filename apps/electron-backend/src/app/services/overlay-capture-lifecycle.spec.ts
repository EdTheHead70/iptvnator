import { EventEmitter } from 'node:events';
import { OverlayTitleScanner } from './overlay-title-scanner.service';
import { openCaptureWindow, requestFrames } from './overlay-capture-window';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import { LOWER_LEFT_BAND_PROFILE } from '@iptvnator/playback/overlay-title';

jest.mock('./overlay-capture-window');
jest.mock('./epg-data-change');
jest.mock('./synthetic-epg-writer');

it('keeps a preview alive when the background scan finishes its final OCR read', async () => {
    const scanWindow = { webContents: {}, destroy: jest.fn() };
    const previewWindow = { webContents: {}, destroy: jest.fn() };
    jest.mocked(openCaptureWindow)
        .mockResolvedValueOnce(scanWindow as never)
        .mockResolvedValueOnce(previewWindow as never);
    const frames = [
        { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 },
    ];
    let releasePreview!: (value: typeof frames) => void;
    let previewStarted!: () => void;
    const previewReady = new Promise<void>((done) => {
        previewStarted = done;
    });
    jest.mocked(requestFrames)
        .mockResolvedValueOnce(frames)
        .mockImplementationOnce(() => {
            previewStarted();
            return new Promise((done) => {
                releasePreview = done;
            });
        });
    jest.mocked(
        SyntheticEpgWriter.prototype.coveredChannelKeys
    ).mockResolvedValue(new Set());
    let releaseOcr!: (
        words: { text: string; confidence: number; y0: number; y1: number }[]
    ) => void;
    let ocrStarted!: () => void;
    const ocrReady = new Promise<void>((done) => {
        ocrStarted = done;
    });
    const ocr = {
        recognize: jest.fn(() => {
            ocrStarted();
            return new Promise((done) => {
                releaseOcr = done;
            });
        }),
        dispose: jest.fn(),
    };
    const profile = {
        ...LOWER_LEFT_BAND_PROFILE,
        stability: { grabs: 1, grabDelayMs: 0, minAgree: 1 },
    };
    const scanner = new OverlayTitleScanner(
        async () => ({}) as never,
        ocr as unknown as OverlayOcrRunner,
        profile
    );
    const channel = {
        channelKey: 'example-cinema',
        displayName: 'Example Cinema',
        streamUrl: 'https://stream.example/live.m3u8',
    };
    const sender = Object.assign(new EventEmitter(), {
        send: jest.fn(),
        isDestroyed: () => false,
    });
    const scan = scanner.start({ channels: [channel] }, sender as never);
    await ocrReady;
    const preview = scanner.previewFrame(channel, profile);
    await previewReady;
    releaseOcr([{ text: 'Example', confidence: 99, y0: 0, y1: 40 }]);
    await scan;
    expect(scanWindow.destroy).toHaveBeenCalled();
    expect(previewWindow.destroy).not.toHaveBeenCalled();
    releasePreview(frames);
    await expect(preview).resolves.toMatchObject({ width: 2, height: 2 });
    expect(previewWindow.destroy).toHaveBeenCalledTimes(1);
});

it('global EPG disable waits for an in-flight writer and refuses new scans', async () => {
    jest.resetAllMocks();
    const window = { webContents: {}, destroy: jest.fn() };
    jest.mocked(openCaptureWindow).mockResolvedValue(window as never);
    jest.mocked(requestFrames).mockResolvedValue([
        { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 },
    ]);
    jest.mocked(
        SyntheticEpgWriter.prototype.coveredChannelKeys
    ).mockResolvedValue(new Set());
    let releaseWrite!: () => void;
    let writing!: () => void;
    const writeReady = new Promise<void>((done) => {
        writing = done;
    });
    jest.mocked(SyntheticEpgWriter.prototype.writeTitle).mockImplementation(
        () => {
            writing();
            return new Promise<void>((done) => {
                releaseWrite = done;
            });
        }
    );
    const profile = {
        ...LOWER_LEFT_BAND_PROFILE,
        stability: { grabs: 1, grabDelayMs: 0, minAgree: 1 },
    };
    const ocr = {
        recognize: jest
            .fn()
            .mockResolvedValue([
                { text: 'Example', confidence: 99, y0: 0, y1: 40 },
            ]),
        dispose: jest.fn(),
    };
    const scanner = new OverlayTitleScanner(
        async () => ({}) as never,
        ocr as unknown as OverlayOcrRunner,
        profile
    );
    const payload = {
        channels: [
            {
                channelKey: 'example-cinema',
                displayName: 'Example Cinema',
                streamUrl: 'https://stream.example/live.m3u8',
            },
        ],
    };
    const sender = Object.assign(new EventEmitter(), {
        send: jest.fn(),
        isDestroyed: () => false,
    });
    const scan = scanner.start(payload, sender as never);
    await writeReady;
    let acknowledged = false;
    const disabled = scanner.setEnabled(false).then(() => {
        acknowledged = true;
    });
    await Promise.resolve();
    expect(acknowledged).toBe(false);
    await expect(scanner.start(payload, sender as never)).resolves.toEqual({
        started: false,
        reason: 'epg-disabled',
    });
    releaseWrite();
    await disabled;
    await scan;
    expect(acknowledged).toBe(true);
    expect(requestFrames).toHaveBeenCalledTimes(1);
});
