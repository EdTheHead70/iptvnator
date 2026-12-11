import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import {
    CHANNELS_PROVIDER,
    PLAYLISTS_PROVIDER,
    SCAN_ENABLED_CHECK,
    SCAN_PROFILE_PROVIDER,
} from '@iptvnator/services/overlay-title-tokens';
import { PlaylistsService } from '@iptvnator/services';
import { SettingsStore } from './services/settings-store.service';
import { historyPlaylistBridgeFactory } from './services/history-sync.providers';
import { FAVORITES_PLAYLIST_BRIDGE } from '@iptvnator/services/favorites-events';
import { favoritesPlaylistBridgeFactory } from './services/favorites-sync.providers';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import {
    HttpClient,
    provideHttpClient,
    withInterceptorsFromDi,
    withInterceptors,
    withFetch,
    withXhr,
} from '@angular/common/http';
import {
    FullscreenOverlayContainer,
    OverlayContainer,
} from '@angular/cdk/overlay';
import {
    ApplicationConfig,
    EnvironmentInjector,
    inject,
    importProvidersFrom,
    provideAppInitializer,
    provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { provideServiceWorker } from '@angular/service-worker';
import { provideEffects } from '@ngrx/effects';
import { provideRouterStore, routerReducer } from '@ngrx/router-store';
import { provideStore } from '@ngrx/store';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { PlaylistEffects, playlistReducer } from '@iptvnator/m3u-state';
import { NgxIndexedDBModule } from 'ngx-indexed-db';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util/tokens';
import { STALKER_PLAYLIST_CONNECTION_EDITOR } from '@iptvnator/playlist/shared/ui/stalker-connection-editor';
import { provideXtreamDataSource } from '@iptvnator/portal/xtream/data-access/data-sources';
import {
    provideParentalLockPlaylistCleanup,
    DataService,
    PROFILE_SWITCHER,
    SETTINGS_PROFILES_STATE,
} from '@iptvnator/services';
import { dbConfig } from '@iptvnator/shared/interfaces';
import type { Channel } from '@iptvnator/shared/interfaces';
import { getInitialLanguage } from './app-language-preference';
import { storeDevtoolsProviders } from '../environments/store-devtools.providers';
import { routes } from './app.routes';
import { ElectronService } from './services/electron.service';
import { ExternalPlaybackService } from './services/external-playback.service';
import { PlayerService } from './services/player.service';
import { provideParentalLockPrompt } from './services/parental-lock-prompt.service';
import {
    activityDataSourceFactory,
    activityEventsFactory,
} from './services/activity-sync.providers';
import { lazyProfileSwitcherFactory } from './services/profile-switcher-lazy';
import { profilesAvailabilityFactory } from './services/profiles-availability';
import { providePortalPlaybackPositions } from './services/portal-playback-positions.service';
import { provideAndroidPlaybackCheckpoint } from './services/android-playback-checkpoint.providers';
import { PwaService } from './services/pwa.service';
import { shouldEnableServiceWorker } from './services/runtime-config';
import { LazyStalkerPlaylistConnectionEditor } from './services/lazy-stalker-playlist-connection-editor';
import { provideWorkspaceShellActions } from './services/workspace-shell-actions.service';
import {
    provideSourceSync,
    sourceAuthInterceptor,
} from './services/source-sync.providers';

// AoT requires an exported function for factories
export function HttpLoaderFactory(http: HttpClient): TranslateHttpLoader {
    return new TranslateHttpLoader(http, './assets/i18n/', '.json');
}

/**
 * Synchronously read the user's preferred language from localStorage so the
 * very first render uses the right locale instead of flashing English first
 * and re-rendering once the IDB-backed settings finish loading.
 *
 * AppDateLocaleService writes the hint when a saved language is applied,
 * including after saving settings, so first-ever boots use English (no hint
 * present yet) and every subsequent boot uses the saved language.
 */
export {
    getInitialLanguage,
    PREFERRED_LANGUAGE_STORAGE_KEY,
} from './app-language-preference';

/**
 * Conditionally provides the necessary service based on the current environment
 */
export function DataFactory() {
    if (window.electron) {
        return inject(ElectronService);
    }
    return inject(PwaService);
}

export const appConfig: ApplicationConfig = {
    providers: [
        provideZonelessChangeDetection(),
        provideRouter(routes, withComponentInputBinding()),
        // No provideAnimations(): nothing declares an Angular animation
        // trigger, and Material 22 animates with CSS, reading
        // prefers-reduced-motion itself. The provider only put the 66 KB
        // animation engine on the initial path, and its renderer deferred
        // every DOM removal, so a routed page stayed beside the next one
        // until the following tick (workspace-shell.md, "Route swaps").
        // CDK overlays (menus, tooltips, dialogs) live in a container under
        // <body>, which the browser hides behind an element in DOM fullscreen.
        // This container follows the fullscreen element instead, so the
        // fullscreen channel panel's sort/context menus and the controls'
        // tooltips render while the player is fullscreen.
        { provide: OverlayContainer, useClass: FullscreenOverlayContainer },
        provideHttpClient(
            ...('HostedAccessApi' in window ? [withFetch()] : [withXhr()]),
            withInterceptorsFromDi(),
            withInterceptors([sourceAuthInterceptor])
        ),
        provideStore({
            router: routerReducer,
            playlistState: playlistReducer,
        }),
        provideEffects([PlaylistEffects]),
        provideRouterStore(),
        ...storeDevtoolsProviders,
        provideServiceWorker('ngsw-worker.js', {
            enabled: shouldEnableServiceWorker(),
            registrationStrategy: 'registerWhenStable:30000',
        }),
        importProvidersFrom(
            NgxIndexedDBModule.forRoot(dbConfig),
            TranslateModule.forRoot({
                defaultLanguage: getInitialLanguage(),
                loader: {
                    provide: TranslateLoader,
                    useFactory: HttpLoaderFactory,
                    deps: [HttpClient],
                },
            })
        ),
        {
            provide: DataService,
            useFactory: DataFactory,
        },
        {
            provide: PLAYLISTS_PROVIDER,
            useFactory: () => {
                const playlists = inject(PlaylistsService);
                // Persisted playlists identify by `_id`; the scheduler
                // contract uses a plain `id`, so map at this boundary.
                return () =>
                    firstValueFrom(playlists.getAllPlaylists()).then((list) =>
                        list.map((playlist) => ({
                            id: playlist._id,
                            serverUrl: playlist.serverUrl,
                        }))
                    );
            },
        },
        {
            provide: SCAN_ENABLED_CHECK,
            useFactory: () => {
                const settingsStore = inject(SettingsStore);
                return () =>
                    // Scanning writes guide data: an opted-out global EPG
                    // preference suspends it just like ordinary EPG activity.
                    settingsStore.getSettings().overlayTitleScanEnabled ===
                        true &&
                    settingsStore.getSettings().epgEnabled !== false;
            },
        },
        {
            provide: SCAN_PROFILE_PROVIDER,
            useFactory: () => {
                const settingsStore = inject(SettingsStore);
                return () => settingsStore.getSettings().overlayTitleProfile;
            },
        },
        {
            provide: CHANNELS_PROVIDER,
            useFactory: () => {
                const playlists = inject(PlaylistsService);
                // Persisted M3U channels live in `playlist.playlist.items`
                // (see the playlist reducer), not a top-level property.
                return (playlistId: string) =>
                    firstValueFrom(playlists.getPlaylist(playlistId)).then(
                        (playlist) => {
                            const items = (
                                playlist as {
                                    playlist?: { items?: Channel[] };
                                }
                            ).playlist?.items;
                            return Array.isArray(items) ? items : [];
                        }
                    );
            },
        },
        {
            provide: PORTAL_PLAYER,
            useExisting: PlayerService,
        },
        {
            provide: PORTAL_EXTERNAL_PLAYBACK,
            useExisting: ExternalPlaybackService,
        },
        ...providePortalPlaybackPositions(),
        // Starts the daily on-screen title scan after bootstrap. The
        // dynamic import keeps the scheduler (and everything only it
        // needs) out of the initial chunk; the ratchet counts those bytes.
        // Settings hydrate first: the immediate startup tick would other-
        // wise read the pre-hydration default and skip an opted-in user.
        provideAppInitializer(async () => {
            const injector = inject(EnvironmentInjector);
            await inject(SettingsStore).loadSettings().catch(() => undefined);
            return import('@iptvnator/services/overlay-title').then((m) =>
                injector.get(m.OverlayTitleScanScheduleService).start(),
            );
        }),
        provideAndroidPlaybackCheckpoint(),
        {
            provide: STALKER_PLAYLIST_CONNECTION_EDITOR,
            useExisting: LazyStalkerPlaylistConnectionEditor,
        },
        ...provideWorkspaceShellActions(),
        ...provideParentalLockPrompt(),
        provideParentalLockPlaylistCleanup(),
        {
            provide: HISTORY_PLAYLIST_BRIDGE,
            useFactory: historyPlaylistBridgeFactory,
        },
        {
            provide: FAVORITES_PLAYLIST_BRIDGE,
            useFactory: favoritesPlaylistBridgeFactory,
        },
        ...provideXtreamDataSource(activityDataSourceFactory),
        {
            provide: PLAYBACK_ACTIVITY_EVENTS,
            useFactory: activityEventsFactory,
        },
        ...provideSourceSync(),
        {
            provide: SETTINGS_PROFILES_STATE,
            useFactory: profilesAvailabilityFactory,
        },
        {
            provide: PROFILE_SWITCHER,
            useFactory: lazyProfileSwitcherFactory,
        },
    ],
};
