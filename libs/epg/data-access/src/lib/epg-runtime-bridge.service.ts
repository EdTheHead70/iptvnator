import type { EpgNativeQueries } from './epg-native-queries';
import { inject, Injectable } from '@angular/core';
import {
    ELECTRON_BRIDGE_EPG_PROGRESS_STATUSES,
    ElectronBridgeApi,
    ElectronBridgeCurrentProgramsOptions,
    ElectronBridgeEpgFetchResult,
    ElectronBridgeEpgMapping,
    ElectronBridgeEpgProgress,
    ElectronBridgeEpgProgressStats,
    ElectronBridgeEpgProgressStatus,
    ElectronBridgeEpgSearchProgram,
    ElectronBridgeEpgSearchResult,
    ElectronBridgeEpgGuideWindow,
    ElectronBridgeEpgFreshnessResult,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeResult,
    ElectronBridgeTrustOptions,
    EpgChannelMetadata,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    ElectronServerEpgClient,
    ElectronServerConnectionService,
} from '@iptvnator/services';

export const EPG_IMPORT_STATUS = ELECTRON_BRIDGE_EPG_PROGRESS_STATUSES;
export type EpgImportStatus = ElectronBridgeEpgProgressStatus;
export type EpgImportStats = ElectronBridgeEpgProgressStats;
export type EpgImportProgress = ElectronBridgeEpgProgress;
export type EpgFetchResult = ElectronBridgeEpgFetchResult;
export type EpgFreshnessResult = ElectronBridgeEpgFreshnessResult;
export type EpgClearResult = ElectronBridgeResult;
export interface EpgLookupOptions extends ElectronBridgeEpgLookupOptions {
    /**
     * Retry the keys the scoped lookup (playlist scope, then Settings-managed
     * global sources) left without a programme against every imported XMLTV
     * source. Off by default: the scopes exist so a playlist's own guide wins
     * over a same-named channel in another playlist's guide. Surfaces with no
     * playlist context — the dashboard live rails — opt in, matching the
     * collection resolver and the timeline, which never scope by source.
     * Renderer-only: it is not forwarded to the desktop bridge.
     */
    anySourceFallback?: boolean;
}
export type EpgCurrentProgramsOptions = ElectronBridgeCurrentProgramsOptions;

type EpgElectronBridge = Pick<
    Partial<ElectronBridgeApi>,
    | 'checkEpgFreshness'
    | 'clearEpgData'
    | 'clearEpgDataForSource'
    | 'fetchEpg'
    | 'forceFetchEpg'
    | 'openEpgFileDialog'
    | 'getChannelPrograms'
    | 'getCurrentProgramsBatch'
    | 'getEpgChannelMetadata'
    | 'getEpgProgramsForChannels'
    | 'getEpgProgramCoverage'
    | 'onEpgProgress'
    | 'searchEpgPrograms'
    | 'getEpgMapping'
    | 'getEpgMappingsBatch'
    | 'setEpgMapping'
    | 'deleteEpgMapping'
    | 'searchEpgChannels'
>;

@Injectable({ providedIn: 'root' })
export class EpgRuntimeBridgeService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly serverConnection = inject(ElectronServerConnectionService);
    private readonly serverEpg = inject(ElectronServerEpgClient);

    get supportsImport(): boolean {
        return this.runtime.supportsEpgImport;
    }

    get supportsProgress(): boolean {
        return this.runtime.supportsEpgProgress;
    }

    get supportsFilePicker(): boolean {
        return this.runtime.supportsEpgFilePicker;
    }

    get supportsProgramLookup(): boolean {
        return this.runtime.supportsEpgProgramLookup;
    }

    get supportsCurrentProgramBatch(): boolean {
        return this.runtime.supportsEpgCurrentProgramBatch;
    }

    get supportsChannelMetadata(): boolean {
        return this.runtime.supportsEpgChannelMetadata;
    }

    get supportsSourceFreshness(): boolean {
        return this.runtime.supportsEpgSourceFreshness;
    }

    get supportsDataManagement(): boolean {
        return this.runtime.supportsEpgDataManagement;
    }

    get supportsGuide(): boolean {
        return this.runtime.supportsEpgGuide;
    }

    get supportsProgramSearch(): boolean {
        return this.runtime.supportsEpgProgramSearch || this.serverConnection.state() === 'connected';
    }

    get supportsEpgMapping(): boolean {
        return this.runtime.supportsEpgMapping;
    }

    cancelFetch(sourceUrl: string): Promise<EpgFetchResult | null> {
        if (!this.runtime.supportsEpgCancel || !sourceUrl.trim()) {
            if (this.serverConnection.state() === 'connected' && sourceUrl.trim()) {
                return this.serverEpg.cancel<EpgFetchResult>(sourceUrl.trim());
            }
            return Promise.resolve(null);
        }
        const cancel = (this.bridge as typeof this.bridge & {
            cancelEpgFetch?: (url: string) => Promise<EpgFetchResult | null>;
        })?.cancelEpgFetch;
        return cancel?.(sourceUrl.trim()) ?? Promise.resolve(null);
    }

    fetchEpg(
        urls: string[],
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        if (!this.runtime.supportsEpgImport && this.serverConnection.state() === 'connected') {
            return urls[0] ? this.serverEpg.refresh<EpgFetchResult>(urls[0]) : Promise.resolve(null);
        }
        if (!this.supportsImport) return Promise.resolve(null);
        return this.withQueries((queries) => queries.fetchEpg(urls, options));
    }

    forceFetchEpg(
        url: string,
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        if (!this.supportsDataManagement) return Promise.resolve(null);
        return this.withQueries((queries) => queries.forceFetchEpg(url, options));
    }

    /** Native picker for a local XMLTV file; null when unsupported or cancelled. */
    pickEpgFile(): Promise<string | null> {
        if (!this.supportsFilePicker) {
            return Promise.resolve(null);
        }

        return this.bridge?.openEpgFileDialog?.() ?? Promise.resolve(null);
    }

    clearEpgData(): Promise<EpgClearResult | null> {
        if (!this.supportsDataManagement) {
            return Promise.resolve(null);
        }

        return this.bridge?.clearEpgData?.() ?? Promise.resolve(null);
    }

    clearEpgDataForSource(sourceUrl: string): Promise<EpgClearResult | null> {
        if (!this.supportsDataManagement) {
            return Promise.resolve(null);
        }

        const normalizedSourceUrl = sourceUrl.trim();
        if (!normalizedSourceUrl) {
            return Promise.resolve(null);
        }

        return (
            this.bridge?.clearEpgDataForSource?.(normalizedSourceUrl) ??
            Promise.resolve(null)
        );
    }

    getChannelPrograms(
        channelId: string,
        options?: EpgLookupOptions
    ): Promise<EpgProgram[] | null> {
        if (!this.runtime.supportsEpgProgramLookup && this.serverConnection.state() === 'connected') {
            return this.serverEpg.programs<EpgProgram[]>({ channelId, ...options });
        }
        if (!this.supportsProgramLookup) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getChannelPrograms(channelId, options));
    }

    getCurrentProgramsBatch(
        channelIds: string[],
        options?: EpgCurrentProgramsOptions
    ): Promise<Record<string, EpgProgram | null> | null> {
        if (!this.supportsCurrentProgramBatch) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getCurrentProgramsBatch(channelIds, options));
    }

    getChannelMetadata(
        channelIds: string[],
        options?: EpgLookupOptions
    ): Promise<Record<string, EpgChannelMetadata | null> | null> {
        if (!this.supportsChannelMetadata) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getChannelMetadata(channelIds, options));
    }

    checkFreshness(
        urls: string[],
        maxAgeHours?: number
    ): Promise<EpgFreshnessResult | null> {
        if (!this.supportsSourceFreshness) return Promise.resolve(null);
        return this.withQueries((queries) => queries.checkFreshness(urls, maxAgeHours));
    }

    getProgramsForChannels(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<Record<string, EpgProgram[]> | null> {
        if (!this.supportsGuide || guideWindow.channelIds.length === 0) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getProgramsForChannels(guideWindow));
    }

    getProgramCoverage(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<string[] | null> {
        if (!this.supportsGuide || guideWindow.channelIds.length === 0) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getProgramCoverage(guideWindow));
    }

    searchPrograms(
        searchTerm: string,
        limit?: number,
        /** Keep only programmes that have not ended at this instant. */
        fromMs?: number
    ): Promise<ElectronBridgeEpgSearchProgram[] | null> {
        if (!this.runtime.supportsEpgProgramSearch && this.serverConnection.state() === 'connected') {
            return this.serverEpg.search<ElectronBridgeEpgSearchResult[]>({
                query: searchTerm,
                limit,
                fromMs,
            });
        }
        if (!this.supportsProgramSearch) return Promise.resolve(null);
        return this.withQueries((queries) => queries.searchPrograms(searchTerm, limit, fromMs));
    }

    getEpgMapping(
        channelKey: string
    ): Promise<ElectronBridgeEpgMapping | null> {
        if (!this.runtime.supportsEpgMapping && this.serverConnection.state() === 'connected') {
            return this.serverEpg.mapping<ElectronBridgeEpgMapping | null>(channelKey);
        }
        if (!this.supportsEpgMapping) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getEpgMapping(channelKey));
    }

    getEpgMappingsBatch(
        channelKeys: string[]
    ): Promise<Record<string, string> | null> {
        if (!this.runtime.supportsEpgMapping && this.serverConnection.state() === 'connected') {
            return this.serverEpg.mappings<Record<string, string> | null>(channelKeys);
        }
        if (!this.supportsEpgMapping || channelKeys.length === 0) return Promise.resolve(null);
        return this.withQueries((queries) => queries.getEpgMappingsBatch(channelKeys));
    }

    setEpgMapping(
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ): Promise<ElectronBridgeResult | null> {
        if (!this.runtime.supportsEpgMapping && this.serverConnection.state() === 'connected') {
            return this.serverEpg.saveMapping<ElectronBridgeResult>(channelKey, { epgChannelId, playlistId });
        }
        if (!this.supportsEpgMapping) return Promise.resolve(null);
        return this.withQueries((queries) => queries.setEpgMapping(channelKey, epgChannelId, playlistId));
    }

    deleteEpgMapping(channelKey: string): Promise<ElectronBridgeResult | null> {
        if (!this.runtime.supportsEpgMapping && this.serverConnection.state() === 'connected') {
            return this.serverEpg.deleteMapping<ElectronBridgeResult>(channelKey);
        }
        if (!this.supportsEpgMapping) return Promise.resolve(null);
        return this.withQueries((queries) => queries.deleteEpgMapping(channelKey));
    }

    searchEpgChannels(
        searchTerm: string,
        limit?: number
    ): Promise<ElectronBridgeEpgSearchResult[] | null> {
        if (!this.supportsEpgMapping) return Promise.resolve(null);
        return this.withQueries((queries) => queries.searchEpgChannels(searchTerm, limit));
    }

    onProgress(callback: (data: EpgImportProgress) => void): void {
        if (!this.supportsProgress) {
            return;
        }

        this.bridge?.onEpgProgress?.(callback);
    }

    private queries: Promise<EpgNativeQueries> | undefined;
    private withQueries<T>(run: (queries: EpgNativeQueries) => Promise<T>): Promise<T> {
        this.queries ??= import('./epg-native-queries').then((module) => new module.EpgNativeQueries(this.preferences)).catch((error) => {
            this.queries = undefined;
            throw error;
        });
        return this.queries.then(run);
    }

    private get bridge(): EpgElectronBridge | undefined {
        if (typeof window === 'undefined') {
            return undefined;
        }

        return window.electron;
    }
}
