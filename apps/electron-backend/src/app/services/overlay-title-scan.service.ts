import type {
    OverlayTitleEpgSink,
    OverlayTitleScanChannel,
} from '@iptvnator/shared/interfaces';
import { retryOverlayTitleRead } from './overlay-title-scan-policy';

export interface OverlayTitleFrameReader {
    read(channel: OverlayTitleScanChannel, signal: AbortSignal, profile?: unknown): Promise<unknown>;
}

export interface OverlayTitleCaptureFailure {
    readonly captureFailure: true;
}

export interface OverlayTitleTextReader {
    read(frame: unknown): Promise<string | undefined>;
}

export interface OverlayTitleScanResult {
    readonly channel: OverlayTitleScanChannel;
    readonly title?: string;
}

export class OverlayTitleScanService {
    constructor(
        private readonly frames: OverlayTitleFrameReader,
        private readonly text: OverlayTitleTextReader,
        private readonly epg: OverlayTitleEpgSink,
    ) {}

    async scan(
        channels: readonly OverlayTitleScanChannel[],
        signal: AbortSignal,
        profile?: unknown,
        epgHours = 24,
        onResult?: (result: OverlayTitleScanResult) => void,
    ): Promise<number> {
        let detected = 0;
        for (const channel of channels) {
            if (signal.aborted) break;
            const title = await retryOverlayTitleRead(
                async () => {
                    const frame = await this.frames.read(channel, signal, profile);
                    if (signal.aborted || isCaptureFailure(frame)) return { value: undefined, retryable: false };
                    const value = await this.text.read(frame);
                    return { value: value ? moveYearToEnd(value) : value, retryable: value === undefined };
                },
                signal,
            );
            if (signal.aborted) break;
            onResult?.({ channel, title });
            if (!title) continue;
            await this.epg.writeTitle({
                channel: channel.channelKey,
                title: moveYearToEnd(title),
                description: `Captured on-screen title from ${channel.displayName}`,
            }, new Date(), Math.max(1, Math.min(24, Math.round(epgHours))), signal);
            detected += 1;
        }
        return detected;
    }

    async readTitle(
        channel: OverlayTitleScanChannel,
        signal: AbortSignal,
        profile?: unknown,
    ): Promise<string | undefined> {
        return retryOverlayTitleRead(async () => {
            const frame = await this.frames.read(channel, signal, profile);
            if (signal.aborted || isCaptureFailure(frame)) return { value: undefined, retryable: false };
            const value = await this.text.read(frame);
            return { value: value ? moveYearToEnd(value) : value, retryable: value === undefined };
        }, signal);
    }

    async persistTitle(
        channel: OverlayTitleScanChannel,
        title: string,
        epgHours = 24,
        signal?: AbortSignal,
    ): Promise<void> {
        await this.epg.writeTitle({
            channel: channel.channelKey,
            title: moveYearToEnd(title),
            description: `Captured on-screen title from ${channel.displayName}`,
        }, new Date(), Math.max(1, Math.min(24, Math.round(epgHours))), signal);
    }
}

function isCaptureFailure(value: unknown): value is OverlayTitleCaptureFailure {
    return !!value && typeof value === 'object' && (value as Record<string, unknown>).captureFailure === true;
}

/** Keep a broadcast year attached to the end of the normalized title. */
export function moveYearToEnd(title: string): string {
    const releaseDate = /\((?:19|20)\d{2}\)|\[(?:19|20)\d{2}\]/g;
    const years = title.match(releaseDate) ?? [];
    if (years.length === 0) return title.trim();
    const withoutYears = title
        .replace(releaseDate, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return `${withoutYears} ${years.join(' ')}`.trim();
}
