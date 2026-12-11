import { OverlayTitleScanQueue, assembleTitle } from './overlay-title-scan-queue';
import type { OcrWord } from '@iptvnator/playback/overlay-title';

const word = (text: string, confidence: number, y0: number, y1: number) => ({
    text,
    confidence,
    y0,
    y1,
});

describe('OverlayTitleScanQueue', () => {
    it('serves channels once each in order', () => {
        const queue = new OverlayTitleScanQueue(
            [
                { channelKey: 'a', displayName: 'A' },
                { channelKey: 'b', displayName: 'B' },
            ],
            3,
        );
        expect(queue.next()?.channelKey).toBe('a');
        expect(queue.next()?.channelKey).toBe('b');
        expect(queue.next()).toBeUndefined();
    });

    it('retries unreadable channels within the attempt budget', () => {
        const channel = { channelKey: 'a', displayName: 'A' };
        const queue = new OverlayTitleScanQueue([channel], 3);
        queue.next();
        queue.retry(channel);
        expect(queue.remaining).toBe(1);
        queue.next();
        queue.retry(channel);
        expect(queue.remaining).toBe(1);
        queue.next();
        queue.retry(channel);
        // Attempt budget exhausted: no further retry.
        expect(queue.remaining).toBe(0);
    });

    it('counts attempts per channel', () => {
        const channel = { channelKey: 'a', displayName: 'A' };
        const queue = new OverlayTitleScanQueue([channel], 3);
        expect(queue.attemptOf('a')).toBe(1);
        queue.next();
        queue.retry(channel);
        expect(queue.attemptOf('a')).toBe(2);
    });
});

describe('assembleTitle', () => {
    const options = { minHeightRatio: 0.5, minConfidence: 60 };

    it('joins confident tall words and drops the subscript year tag', () => {
        const words: OcrWord[] = [
            word('HEART', 96, 100, 148),
            word('G00)', 39, 118, 152),
            word('THE', 96, 160, 208),
            word('BEAST', 96, 160, 209),
        ];
        expect(assembleTitle(words, options)).toBe('HEART THE BEAST');
    });

    it('returns null when nothing title-like survives', () => {
        const words: OcrWord[] = [word('029)', 40, 100, 148)];
        expect(assembleTitle(words, options)).toBeNull();
    });
});
