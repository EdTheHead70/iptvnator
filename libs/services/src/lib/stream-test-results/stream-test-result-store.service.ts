import { computed, inject, Injectable, signal, Signal } from '@angular/core';
import {
    HiddenChannelsStore,
    StreamTestChannelResult,
    StreamTestChannelStatus,
    StreamTestResultStore,
    HIDDEN_CHANNELS_STORE_KEY,
    STREAM_TEST_RESULTS_STORE_KEY,
    normalizeHiddenChannelsStore,
    normalizeStreamTestResultStore,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from '../database-electron.service';
import { RuntimeCapabilitiesService } from '../runtime-capabilities.service';

/**
 * Persistence for group-stream-test outcomes and hidden channels.
 *
 * Both stores are keyed by playlist id; channels by their playlist URL,
 * which survives re-imports. Electron keeps them in the SQLite `app_state`
 * table, the PWA in localStorage — same split as the parental locks.
 *
 * A read failure is distinct from an absent store: the store stays
 * `unreadable` and refuses writes built on the empty in-memory copy,
 * so a transient storage failure cannot wipe persisted results.
 */
@Injectable({ providedIn: 'root' })
export class StreamTestResultStoreService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly databaseService = inject(DatabaseService);

    private readonly resultsState = signal<StreamTestResultStore>({});
    private readonly hiddenState = signal<HiddenChannelsStore>({});
    private readonly resultsLoadedState = signal(false);
    private readonly hiddenLoadedState = signal(false);
    private loading: Promise<void> | null = null;
    private writeQueue: Promise<unknown> = Promise.resolve();

    private get resultsUnreadable(): boolean {
        return !this.resultsLoadedState();
    }
    private get hiddenUnreadable(): boolean {
        return !this.hiddenLoadedState();
    }

    private get usesAppState(): boolean {
        return this.runtime.supportsAppStateStorage;
    }

    /** Loads both stores once; later calls reuse the in-memory copy. */
    async ensureLoaded(): Promise<void> {
        if (this.loading) {
            await this.loading;
            return;
        }
        this.loading = (async () => {
                const [results, hidden] = await Promise.all([
                    this.read(STREAM_TEST_RESULTS_STORE_KEY),
                    this.read(HIDDEN_CHANNELS_STORE_KEY),
                ]);
                if (results !== null) {
                    this.resultsState.set(
                        normalizeStreamTestResultStore(
                            results.value ? JSON.parse(results.value) : {}
                        )
                    );
                    this.resultsLoadedState.set(true);
                }
                if (hidden !== null) {
                    this.hiddenState.set(
                        normalizeHiddenChannelsStore(
                            hidden.value ? JSON.parse(hidden.value) : {}
                        )
                    );
                    this.hiddenLoadedState.set(true);
                }
            })();
        await this.loading;
        // A failed read must not stick: clear the memo so the next call
        // retries instead of permanently treating storage as unreadable.
        if (!this.resultsLoadedState() || !this.hiddenLoadedState()) {
            this.loading = null;
        }
    }

    /**
     * Reactive view of the playlist's last test results, keyed by channel
     * URL. Empty until `ensureLoaded` resolved; components call that once
     * per playlist switch.
     */
    resultsFor(playlistId: string): Signal<Record<string, StreamTestChannelResult>> {
        return computed(() => this.resultsState()[playlistId] ?? {});
    }

    /** Reactive hidden-channel set for the playlist. */
    hiddenFor(playlistId: string): Signal<Set<string>> {
        return computed(
            () => new Set(this.hiddenState()[playlistId] ?? [])
        );
    }

    /**
     * Records group-test outcomes. Entries overwrite previous results;
     * channels absent from `entries` keep their old status.
     */
    async recordResults(
        playlistId: string,
        entries: readonly { url: string; status: StreamTestChannelStatus }[]
    ): Promise<void> {
        await this.enqueue(async () => {
            await this.ensureLoaded();
            if (this.resultsUnreadable || entries.length === 0) return;
            const checkedAt = Date.now();
            const playlistResults = {
                ...(this.resultsState()[playlistId] ?? {}),
            };
            for (const entry of entries) {
                playlistResults[entry.url] = {
                    status: entry.status,
                    checkedAt,
                };
            }
            this.resultsState.set({
                ...this.resultsState(),
                [playlistId]: playlistResults,
            });
            await this.writeResults();
        });
    }

    async hideChannels(playlistId: string, urls: readonly string[]): Promise<void> {
        await this.editHidden(playlistId, (current) => [
            ...new Set([...current, ...urls]),
        ]);
    }

    async unhideChannels(
        playlistId: string,
        urls: readonly string[]
    ): Promise<void> {
        await this.editHidden(
            playlistId,
            (current) => current.filter((url) => !urls.includes(url)),
            { dropPlaylistWhenEmpty: true }
        );
    }

    private async editHidden(
        playlistId: string,
        edit: (current: readonly string[]) => string[],
        { dropPlaylistWhenEmpty = false } = {}
    ): Promise<void> {
        await this.enqueue(async () => {
            await this.ensureLoaded();
            if (this.hiddenUnreadable) return;
            const next = edit(this.hiddenState()[playlistId] ?? []);
            const store = { ...this.hiddenState() };
            if (next.length === 0 && dropPlaylistWhenEmpty) {
                delete store[playlistId];
            } else {
                store[playlistId] = next;
            }
            this.hiddenState.set(store);
            await this.writeHidden();
        });
    }

    /** Mutations run one at a time: each rewrite snapshots the whole store. */
    private enqueue<T>(operation: () => Promise<T>): Promise<T> {
        const run = this.writeQueue.then(operation, operation);
        this.writeQueue = run.catch(() => undefined);
        return run;
    }

    private async writeResults(): Promise<boolean> {
        return this.write(
            STREAM_TEST_RESULTS_STORE_KEY,
            JSON.stringify(normalizeStreamTestResultStore(this.resultsState()))
        );
    }

    private async writeHidden(): Promise<boolean> {
        return this.write(
            HIDDEN_CHANNELS_STORE_KEY,
            JSON.stringify(normalizeHiddenChannelsStore(this.hiddenState()))
        );
    }

    private async read(
        key: string
    ): Promise<{ value: string | null } | null> {
        if (this.usesAppState) {
            return this.databaseService.readAppState(key);
        }
        try {
            return { value: localStorage.getItem(key) };
        } catch {
            return null;
        }
    }

    private async write(key: string, value: string): Promise<boolean> {
        if (this.usesAppState) {
            return this.databaseService.setAppState(key, value);
        }
        try {
            localStorage.setItem(key, value);
            return localStorage.getItem(key) === value;
        } catch {
            return false;
        }
    }
}
