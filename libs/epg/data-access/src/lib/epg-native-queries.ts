import {
    captureResultAtProviderClock,
    type CaptureProgrammeResult,
} from './epg-capture-clock';
import type {
    ElectronBridgeApi,
    ElectronBridgeEpgMapping,
    ElectronBridgeEpgSearchProgram,
    ElectronBridgeEpgSearchResult,
    ElectronBridgeEpgGuideWindow,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeResult,
    ElectronBridgeTrustOptions,
    EpgChannelMetadata,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import type { EpgPreferencesService } from '@iptvnator/services';
import type {
    EpgLookupOptions,
    EpgCurrentProgramsOptions,
    EpgFetchResult,
    EpgFreshnessResult,
} from './epg-runtime-bridge.service';

type EpgElectronBridge = Partial<ElectronBridgeApi>;

/** On-demand native requests; the eager facade owns capability checks and events. */
export class EpgNativeQueries {
    constructor(private readonly preferences: EpgPreferencesService) {}

    fetchEpg(
        urls: string[],
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        return this.preferences.run(
            () =>
                this.bridge?.fetchEpg?.(urls, options) ?? Promise.resolve(null),
            null
        );
    }

    forceFetchEpg(
        url: string,
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        return this.preferences.run(
            () =>
                this.bridge?.forceFetchEpg?.(url, options) ??
                Promise.resolve(null),
            null
        );
    }

    /** Native picker for a local XMLTV file; null when unsupported or cancelled. */

    async getChannelPrograms(
        channelId: string,
        options?: EpgLookupOptions
    ): Promise<EpgProgram[] | null> {
        const bridge = this.bridge;
        const lookup = bridge?.getChannelPrograms;
        if (!lookup) {
            return Promise.resolve(null);
        }

        await this.preferences.ready?.();
        options = this.withDisplayClock(options);
        return this.runCaptureRequest(
            () =>
                options
                    ? lookup.call(bridge, channelId, options)
                    : lookup.call(bridge, channelId),
            null
        );
    }

    async getCurrentProgramsBatch(
        channelIds: string[],
        options?: EpgCurrentProgramsOptions
    ): Promise<Record<string, EpgProgram | null> | null> {
        const bridge = this.bridge;
        const lookup = bridge?.getCurrentProgramsBatch;
        if (!lookup) {
            return Promise.resolve(null);
        }

        await this.preferences.ready?.();
        options = this.withDisplayClock(options);
        return this.runCaptureRequest(
            () =>
                options
                    ? lookup.call(bridge, channelIds, options)
                    : lookup.call(bridge, channelIds),
            null
        );
    }

    getChannelMetadata(
        channelIds: string[],
        options?: EpgLookupOptions
    ): Promise<Record<string, EpgChannelMetadata | null> | null> {
        const bridge = this.bridge;
        const lookup = bridge?.getEpgChannelMetadata;
        if (!lookup) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                options
                    ? lookup.call(bridge, channelIds, options)
                    : lookup.call(bridge, channelIds),
            null
        );
    }

    checkFreshness(
        urls: string[],
        maxAgeHours?: number
    ): Promise<EpgFreshnessResult | null> {
        return this.preferences.run(
            () =>
                this.bridge?.checkEpgFreshness?.(urls, maxAgeHours) ??
                Promise.resolve(null),
            null
        );
    }

    async getProgramsForChannels(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<Record<string, EpgProgram[]> | null> {
        await this.preferences.ready?.();
        guideWindow = this.withDisplayClock(guideWindow) ?? guideWindow;
        return this.runCaptureRequest(
            () =>
                this.bridge?.getEpgProgramsForChannels?.(guideWindow) ??
                Promise.resolve(null),
            null
        );
    }

    async getProgramCoverage(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<string[] | null> {
        await this.preferences.ready?.();
        guideWindow = this.withDisplayClock(guideWindow) ?? guideWindow;
        return this.preferences.run(
            () =>
                this.bridge?.getEpgProgramCoverage?.(guideWindow) ??
                Promise.resolve(null),
            null
        );
    }

    searchPrograms(
        searchTerm: string,
        limit?: number,
        /** Keep only programmes that have not ended at this instant. */
        fromMs?: number
    ): Promise<ElectronBridgeEpgSearchProgram[] | null> {
        return this.runCaptureRequest(
            () =>
                (this.displayOffset()
                    ? this.bridge?.searchEpgPrograms?.(
                          searchTerm,
                          limit,
                          fromMs,
                          this.displayOffset()
                      )
                    : this.bridge?.searchEpgPrograms?.(
                          searchTerm,
                          limit,
                          fromMs
                      )) ?? Promise.resolve(null),
            null
        );
    }

    getEpgMapping(
        channelKey: string
    ): Promise<ElectronBridgeEpgMapping | null> {
        return this.preferences.run(
            () =>
                this.bridge?.getEpgMapping?.(channelKey) ??
                Promise.resolve(null),
            null
        );
    }

    getEpgMappingsBatch(
        channelKeys: string[]
    ): Promise<Record<string, string> | null> {
        return this.preferences.run(
            () =>
                this.bridge?.getEpgMappingsBatch?.(channelKeys) ??
                Promise.resolve(null),
            null
        );
    }

    setEpgMapping(
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ): Promise<ElectronBridgeResult | null> {
        return (
            this.bridge?.setEpgMapping?.(
                channelKey,
                epgChannelId,
                playlistId
            ) ?? Promise.resolve(null)
        );
    }

    deleteEpgMapping(channelKey: string): Promise<ElectronBridgeResult | null> {
        return (
            this.bridge?.deleteEpgMapping?.(channelKey) ?? Promise.resolve(null)
        );
    }

    searchEpgChannels(
        searchTerm: string,
        limit?: number
    ): Promise<ElectronBridgeEpgSearchResult[] | null> {
        return this.preferences.run(
            () =>
                this.bridge?.searchEpgChannels?.(searchTerm, limit) ??
                Promise.resolve(null),
            null
        );
    }

    private async runCaptureRequest<T extends CaptureProgrammeResult>(
        request: () => Promise<T>,
        empty: T
    ): Promise<T | null> {
        await this.preferences.ready?.();
        const offset = this.displayOffset();
        const result = await this.preferences.run(request, empty);
        if (!offset || !result) return result;
        return offset === this.displayOffset()
            ? captureResultAtProviderClock(result, offset)
            : null;
    }

    private displayOffset(): number {
        return this.preferences.displayOffsetMinutes?.() ?? 0;
    }

    private withDisplayClock<T extends ElectronBridgeEpgLookupOptions>(
        options?: T
    ): T | undefined {
        const offset = this.displayOffset();
        return offset
            ? ({ ...options, displayOffsetMinutes: offset } as T)
            : options;
    }

    private get bridge(): EpgElectronBridge | undefined {
        if (typeof window === 'undefined') {
            return undefined;
        }

        return window.electron;
    }
}
