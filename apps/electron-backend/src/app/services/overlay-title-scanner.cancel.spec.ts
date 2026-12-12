import { EventEmitter } from 'node:events';
import { OverlayTitleScanner } from './overlay-title-scanner.service';
import { openCaptureWindow, requestFrames } from './overlay-capture-window';
import { SyntheticEpgWriter } from './synthetic-epg-writer';
import { OverlayOcrRunner } from './overlay-ocr-runner';
import type { AppDatabase } from '../database/database.types';

jest.mock('./overlay-capture-window');
jest.mock('./synthetic-epg-writer');
jest.mock('./overlay-ocr-runner');
describe('OverlayTitleScanner cancellation', () => {
    it('interrupts a pending OCR read, destroys capture, skips writes and cancels queued scans', async () => {
        const destroy = jest.fn();
        jest.mocked(openCaptureWindow).mockResolvedValue({
            webContents: {},
            destroy,
        } as never);
        jest.mocked(requestFrames).mockResolvedValue([
            { data: new Uint8ClampedArray(16).fill(100), width: 2, height: 2 },
        ]);
        jest.mocked(
            SyntheticEpgWriter.prototype.coveredChannelKeys
        ).mockResolvedValue(new Set());
        let started!: () => void;
        const reading = new Promise<void>((resolve) => {
            started = resolve;
        });
        const ocr = {
            recognize: jest.fn(() => {
                started();
                return new Promise(() => undefined);
            }),
            dispose: jest.fn().mockResolvedValue(undefined),
        };
        const scanner = new OverlayTitleScanner(
            async () => ({}) as AppDatabase,
            ocr as unknown as OverlayOcrRunner
        );
        const sender = Object.assign(new EventEmitter(), {
            send: jest.fn(),
            isDestroyed: () => false,
        });
        const payload = {
            channels: [
                {
                    channelKey: 'example',
                    displayName: 'Example',
                    streamUrl: 'https://stream.example/live',
                },
            ],
        };
        const run = scanner.start(payload, sender as never);
        await reading;
        const queued = scanner.start(payload, sender as never);
        scanner.cancel();
        await run;
        await expect(queued).resolves.toEqual({
            started: false,
            reason: 'cancelled',
        });
        expect(destroy).toHaveBeenCalled();
        expect(SyntheticEpgWriter.prototype.writeTitle).not.toHaveBeenCalled();
        expect(sender.send).toHaveBeenLastCalledWith(
            'OVERLAY_TITLE_SCAN_PROGRESS',
            expect.objectContaining({ done: true, cancelled: true })
        );
        expect(scanner.isRunning).toBe(false);
    });
});
