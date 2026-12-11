import {
    cleanTitleText,
    selectTitleWords,
    type OcrWord,
} from '@iptvnator/playback/overlay-title';

/**
 * Pure scheduling state for an on-screen title scan: which channel is next
 * and how failed/unreadable channels are retried. The title holds all day,
 * so an unreadable frame (bright scene, credits, transition) does not need a
 * same-moment fix — the channel is re-queued behind the rest and retried a
 * bounded number of times before it is reported as unreadable.
 */
export interface ScanChannelRef {
    readonly channelKey: string;
    readonly displayName: string;
}

export class OverlayTitleScanQueue {
    private pending: ScanChannelRef[];
    private readonly attempts = new Map<string, number>();

    constructor(
        channels: readonly ScanChannelRef[],
        private readonly maxAttempts: number,
    ) {
        this.pending = [...channels];
    }

    get remaining(): number {
        return this.pending.length;
    }

    next(): ScanChannelRef | undefined {
        return this.pending.shift();
    }

    /**
     * Re-queue a channel whose frames could not be read this attempt.
     * Returns true when the channel was requeued, false when its attempts
     * are exhausted (the caller then counts it as unreadable).
     */
    retry(channel: ScanChannelRef): boolean {
        const count = (this.attempts.get(channel.channelKey) ?? 0) + 1;
        this.attempts.set(channel.channelKey, count);
        if (count < this.maxAttempts) {
            this.pending.push(channel);
            return true;
        }
        return false;
    }

    /** Attempt number (1-based) for a channel. */
    attemptOf(channelKey: string): number {
        return (this.attempts.get(channelKey) ?? 0) + 1;
    }
}

/**
 * Post-OCR title assembly: applies the profile's word filters and the
 * token cleanup, and returns null when nothing title-like remains.
 */
export function assembleTitle(
    words: readonly OcrWord[],
    options: { minHeightRatio: number; minConfidence: number },
): string | null {
    const text = cleanTitleText(
        selectTitleWords(words, options).join(' '),
    );
    return text || null;
}
