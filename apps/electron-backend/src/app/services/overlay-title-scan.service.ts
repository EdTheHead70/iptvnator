import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { retryOverlayTitleRead } from './overlay-title-scan-policy';
import { SyntheticEpgWriter } from './synthetic-epg-writer';

export interface OverlayTitleFrameReader {
    read(channel: OverlayTitleScanChannel, signal: AbortSignal, profile?: unknown): Promise<unknown>;
}

export interface OverlayTitleTextReader {
    read(frame: unknown): Promise<string | undefined>;
}

export class OverlayTitleScanService {
    constructor(
        private readonly frames: OverlayTitleFrameReader,
        private readonly text: OverlayTitleTextReader,
        private readonly epg: SyntheticEpgWriter,
    ) {}

    async scan(
        channels: readonly OverlayTitleScanChannel[],
        signal: AbortSignal,
        profile?: unknown,
        epgHours = 24,
    ): Promise<number> {
        let detected = 0;
        for (const channel of channels) {
            if (signal.aborted) break;
            const title = await retryOverlayTitleRead(
                async () => {
                    const frame = await this.frames.read(channel, signal, profile);
                    const value = await this.text.read(frame);
                    return { value, retryable: value === undefined };
                },
                signal,
            );
            if (!title) continue;
            await this.epg.writeTitle({
                channel: channel.channelKey,
                title,
                description: `Captured on-screen title from ${channel.displayName}`,
            }, new Date(), Math.max(1, Math.min(24, Math.round(epgHours))));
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
            const value = await this.text.read(frame);
            return { value, retryable: value === undefined };
        }, signal);
    }
}
