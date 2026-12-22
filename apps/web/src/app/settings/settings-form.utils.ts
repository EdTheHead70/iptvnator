import { isSuperSportsPak } from '@iptvnator/shared/interfaces';
import { normalizeAgeRatingCountry } from '@iptvnator/shared/interfaces/age-rating';
import {
    AbstractControl,
    FormArray,
    FormBuilder,
    FormControl,
    ValidationErrors,
    Validators,
} from '@angular/forms';
import {
    AppUpdateChannel,
    CoverSize,
    DEFAULT_APP_UPDATE_CHANNEL,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    DEFAULT_TMDB_SETTINGS,
    DEFAULT_STREAM_TESTING_SETTINGS,
    createDefaultOverlayTitleProfile,
    normalizeStreamTestingSettings,
    EpgViewMode,
    Language,
    normalizeAppUpdateChannel,
    normalizeDashboardRailsSettings,
    normalizeEmbeddedMpvExtraOptions,
    normalizeExternalPlayerArguments,
    normalizeEpgOffsetMinutes,
    normalizeParentalLockRelockMinutes,
    normalizeStartupWindowMode,
    normalizeSystemTheme,
    normalizeThemeAccent,
    Settings,
    StartupBehavior,
    StartupWindowMode,
    StreamFormat,
    Theme,
    ThemeAccent,
    validateEmbeddedMpvExtraOptions,
    validateEpgSourceReferenceControl,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';

/**
 * Rejects malformed lines and the option keys the embed depends on, so a
 * value that the main process would have to drop never gets saved.
 */
export function embeddedMpvExtraOptionsValidator(
    control: AbstractControl
): ValidationErrors | null {
    // Only the embedded MPV player consumes these lines. While another player
    // is selected the field is hidden, and a stale error must not keep the
    // whole settings form unsaveable.
    if (control.parent?.get('player')?.value !== VideoPlayer.EmbeddedMpv) {
        return null;
    }
    return validateEmbeddedMpvExtraOptions(control.value);
}

/**
 * An EPG source is a remote XMLTV link or a local file (absolute path or
 * `file:` URL); the accepted shapes live in `@iptvnator/shared/interfaces`
 * so the playlist dialog validates identically.
 */
export function createEpgUrlControl(value = ''): FormControl<string | null> {
    return new FormControl(value, [validateEpgSourceReferenceControl]);
}

export function createSettingsForm(
    formBuilder: FormBuilder,
    supportsEpg: boolean,
    supportsEpgDisplay = supportsEpg
) {
    const form = formBuilder.group({
        streamTesting: formBuilder.group({
            hideFailed: DEFAULT_STREAM_TESTING_SETTINGS.hideFailed,
            restoreRecovered: DEFAULT_STREAM_TESTING_SETTINGS.restoreRecovered,
            failureThreshold: [
                DEFAULT_STREAM_TESTING_SETTINGS.failureThreshold,
                [
                    Validators.required,
                    Validators.min(1),
                    Validators.max(10),
                    Validators.pattern(/^\d+$/),
                ],
            ],
            concurrency: [
                DEFAULT_STREAM_TESTING_SETTINGS.concurrency,
                [
                    Validators.required,
                    Validators.min(1),
                    Validators.max(8),
                    Validators.pattern(/^\d+$/),
                ],
            ],
            timeoutSeconds: [
                DEFAULT_STREAM_TESTING_SETTINGS.timeoutSeconds,
                [
                    Validators.required,
                    Validators.min(1),
                    Validators.max(60),
                    Validators.pattern(/^\d+$/),
                ],
            ],
            method: [DEFAULT_STREAM_TESTING_SETTINGS.method],
            headFallback: [DEFAULT_STREAM_TESTING_SETTINGS.headFallback],
            rangeBytes: [DEFAULT_STREAM_TESTING_SETTINGS.rangeBytes],
            cacheSeconds: [
                DEFAULT_STREAM_TESTING_SETTINGS.cacheSeconds,
                [
                    Validators.required,
                    Validators.min(0),
                    Validators.max(3600),
                    Validators.pattern(/^\d+$/),
                ],
            ],
        }),
        player: [VideoPlayer.VideoJs],
        webPlayerSharedControls: true,
        playerAmbientMode: false,
        detailTrailerBackdrop: false,
        seriesAutoplay: true,
        playerUpNextRail: true,
        playerUpNextCard: true,
        fullscreenChannelPanel: true,
        vodAutoFailover: false,
        m3uVodDetails: true,
        ageRatingCountry: 'auto',
        ...(supportsEpg
            ? { epgUrl: new FormArray<FormControl<string | null>>([]) }
            : {}),
        streamFormat: StreamFormat.AutoStreamFormat,
        openStreamOnDoubleClick: false,
        language: Language.ENGLISH,
        showCaptions: false,
        showDashboard: true,
        dashboardRails: formBuilder.group({
            hero: DEFAULT_DASHBOARD_RAILS_SETTINGS.hero,
            continueWatching: DEFAULT_DASHBOARD_RAILS_SETTINGS.continueWatching,
            liveFavorites: DEFAULT_DASHBOARD_RAILS_SETTINGS.liveFavorites,
            recentlyWatchedLive:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.recentlyWatchedLive,
            favoriteMoviesAndSeries:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.favoriteMoviesAndSeries,
            recentSources: DEFAULT_DASHBOARD_RAILS_SETTINGS.recentSources,
            xtreamRecentlyAdded:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.xtreamRecentlyAdded,
            tmdbTrending: DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbTrending,
            tmdbRecommendations:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbRecommendations,
        }),
        startupBehavior: StartupBehavior.FirstView,
        startupWindowMode: 'normal' as StartupWindowMode,
        updateChannel: DEFAULT_APP_UPDATE_CHANNEL as AppUpdateChannel,
        showExternalPlaybackBar: true,
        stripCountryPrefix: false,
        hideDuplicateChannels: true,
        theme: Theme.SystemTheme,
        themeAccent: null as ThemeAccent | null,
        systemLightTheme: Theme.LightTheme as Theme,
        systemDarkTheme: Theme.DarkTheme as Theme,
        mpvPlayerPath: '',
        mpvPlayerArguments: '',
        mpvReuseInstance: false,
        vlcPlayerPath: '',
        vlcPlayerArguments: '',
        vlcReuseInstance: false,
        remoteControl: false,
        remoteControlPort: [
            8765,
            [
                Validators.required,
                Validators.min(1),
                Validators.max(65535),
                Validators.pattern(/^\d+$/),
            ],
        ],
        recordingFolder: '',
        embeddedMpvFrameCopy: false,
        embeddedMpvExtraOptions: ['', [embeddedMpvExtraOptionsValidator]],
        embeddedMpvAutoReconnect: true,
        portalConnectivityGuard: true,
        coverSize: 'medium' as CoverSize,
        showCoverTitles: true,
        ...(supportsEpg ? { preferUploadedEpgOverXtream: false } : {}),
        // View mode and offset shape every guide, a portal's own included.
        ...(supportsEpgDisplay
            ? {
                  scheduleRefreshOnStartup: true,
                  scheduleRefreshHours: new FormControl(12, [
                      Validators.required, Validators.min(1), Validators.max(168), Validators.pattern(/^\d+$/),
                  ]),
                  epgEnabled: true,
                  epgViewMode: 'timeline' as EpgViewMode,
                  epgOffsetMinutes: new FormControl<number>(0, [
                      Validators.required,
                      Validators.min(-720),
                      Validators.max(720),
                      Validators.pattern(/^-?\d+$/),
                  ]),
                  preferEpgIcons: false,
                  overlayTitleMaxStreams: new FormControl<number>(1, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]),
                  overlayTitleScanEnabled: false,
                  overlayTitleScanOnStartup: true,
                  overlayTitleScanIntervalMinutes: new FormControl<number>(60, [Validators.required, Validators.min(5), Validators.max(1440), Validators.pattern(/^\d+$/)]),
                  overlayTitleEpgHours: new FormControl<number>(24, [Validators.required, Validators.min(1), Validators.max(24), Validators.pattern(/^\d+$/)]),
                  overlayTitleProfile: formBuilder.group({
                      minConfidence: [50, [Validators.min(0), Validators.max(100)]],
                      retryCount: [2, [Validators.min(0), Validators.max(5)]],
                      crop: formBuilder.group({
                          xFrac: [0], yFrac: [0.08], wFrac: [0.175], hFrac: [0.2],
                      }),
                      regions: formBuilder.group({
                          title: formBuilder.group({ xFrac: [0.22], yFrac: [0.08], wFrac: [0.55], hFrac: [0.12], minConfidence: [50], retryCount: [2] }),
                          date: formBuilder.group({ xFrac: [0.22], yFrac: [0.72], wFrac: [0.56], hFrac: [0.22], minConfidence: [70], retryCount: [3] }),
                          seasonEpisode: formBuilder.group({ xFrac: [0], yFrac: [0.42], wFrac: [0.4], hFrac: [0.12] }),
                      }),
                  }),
              }
            : {}),
        tmdb: formBuilder.group({
            enabled: DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: DEFAULT_TMDB_SETTINGS.apiKey ?? '',
        }),
    });
    // The extra-options validator reads the sibling `player` control, which
    // Angular does not track as a dependency: re-validate on player changes
    // so a hidden field's stale error cannot block Save.
    form.get('player')?.valueChanges.subscribe(() =>
        form.get('embeddedMpvExtraOptions')?.updateValueAndValidity()
    );
    const resetHiddenInterval = () => {
        const hours = form.get('scheduleRefreshHours');
        const sources = form.get('epgUrl')?.value ?? [];
        if (hours?.invalid && (!form.get('epgEnabled')?.value || !sources.some(isSuperSportsPak))) {
            hours.reset(12, { emitEvent: false });
        }
    };
    form.get('epgUrl')?.valueChanges.subscribe(resetHiddenInterval);
    form.get('epgEnabled')?.valueChanges.subscribe(resetHiddenInterval);
    const syncEpgControls = (enabled: boolean): void => {
        for (const name of [
            'epgUrl',
            'epgViewMode',
            'epgOffsetMinutes',
            'preferUploadedEpgOverXtream',
        ]) {
            const control = form.get(name);
            if (enabled) control?.enable({ emitEvent: false });
            else control?.disable({ emitEvent: false });
        }
    };
    form.get('epgEnabled')?.valueChanges.subscribe((enabled) =>
        syncEpgControls(enabled !== false)
    );
    return form;
}

export type SettingsForm = ReturnType<typeof createSettingsForm>;

export function applyEpgUrlsToFormArray(
    epgUrl: FormArray,
    epgUrls: string[] | string
): void {
    const urls = Array.isArray(epgUrls) ? epgUrls : [epgUrls];
    const filteredUrls = urls
        .map((url) => url.trim())
        .filter((url) => url !== '');

    const disabled = epgUrl.disabled;
    filteredUrls.forEach((url) => {
        const control = createEpgUrlControl(url);
        if (disabled) control.disable({ emitEvent: false });
        epgUrl.push(control);
    });
}

export function createSettingsFromFormValue(
    settingsForm: SettingsForm,
    currentSettings: Settings
): Settings {
    const value = settingsForm.getRawValue();
    const epgUrl = Array.isArray(value.epgUrl)
        ? value.epgUrl.filter((url): url is string => typeof url === 'string')
        : (currentSettings.epgUrl ?? []);

    return {
        streamTesting: normalizeStreamTestingSettings(value.streamTesting),
        player: value.player ?? VideoPlayer.VideoJs,
        webPlayerSharedControls: value.webPlayerSharedControls ?? true,
        playerAmbientMode: value.playerAmbientMode ?? false,
        detailTrailerBackdrop: value.detailTrailerBackdrop ?? false,
        seriesAutoplay: value.seriesAutoplay !== false,
        playerUpNextRail: value.playerUpNextRail ?? true,
        playerUpNextCard: value.playerUpNextCard ?? true,
        fullscreenChannelPanel: value.fullscreenChannelPanel ?? true,
        vodAutoFailover: value.vodAutoFailover ?? false,
        m3uVodDetails: value.m3uVodDetails ?? true,
        ageRatingCountry: normalizeAgeRatingCountry(value.ageRatingCountry),
        streamFormat: value.streamFormat ?? StreamFormat.AutoStreamFormat,
        openStreamOnDoubleClick: value.openStreamOnDoubleClick ?? false,
        language: value.language ?? Language.ENGLISH,
        showCaptions: value.showCaptions ?? false,
        showDashboard: value.showDashboard ?? true,
        dashboardRails: normalizeDashboardRailsSettings(value.dashboardRails),
        startupBehavior: value.startupBehavior ?? StartupBehavior.FirstView,
        startupWindowMode: normalizeStartupWindowMode(value.startupWindowMode),
        updateChannel: normalizeAppUpdateChannel(value.updateChannel),
        showExternalPlaybackBar: value.showExternalPlaybackBar ?? true,
        stripCountryPrefix: value.stripCountryPrefix ?? false,
        hideDuplicateChannels: value.hideDuplicateChannels !== false,
        theme: value.theme ?? Theme.SystemTheme,
        themeAccent: normalizeThemeAccent(value.themeAccent),
        systemLightTheme: normalizeSystemTheme(value.systemLightTheme, 'light'),
        systemDarkTheme: normalizeSystemTheme(value.systemDarkTheme, 'dark'),
        mpvPlayerPath: normalizeExternalPlayerPath(value.mpvPlayerPath),
        mpvPlayerArguments: normalizeExternalPlayerArguments(
            value.mpvPlayerArguments
        ),
        mpvReuseInstance: value.mpvReuseInstance ?? false,
        vlcPlayerPath: normalizeExternalPlayerPath(value.vlcPlayerPath),
        vlcPlayerArguments: normalizeExternalPlayerArguments(
            value.vlcPlayerArguments
        ),
        vlcReuseInstance: value.vlcReuseInstance ?? false,
        remoteControl: value.remoteControl ?? false,
        remoteControlPort: Number(value.remoteControlPort ?? 8765),
        recordingFolder: value.recordingFolder ?? '',
        embeddedMpvFrameCopy: value.embeddedMpvFrameCopy ?? false,
        embeddedMpvExtraOptions: normalizeEmbeddedMpvExtraOptions(
            value.embeddedMpvExtraOptions
        ),
        embeddedMpvAutoReconnect: value.embeddedMpvAutoReconnect ?? true,
        portalConnectivityGuard: value.portalConnectivityGuard !== false,
        coverSize: value.coverSize ?? 'medium',
        showCoverTitles: value.showCoverTitles !== false,
        scheduleRefreshOnStartup: value.scheduleRefreshOnStartup ?? currentSettings.scheduleRefreshOnStartup ?? true,
        scheduleRefreshHours: Number(value.scheduleRefreshHours ?? currentSettings.scheduleRefreshHours ?? 12),
        epgEnabled: value.epgEnabled ?? currentSettings.epgEnabled ?? true,
        epgUrl,
        preferUploadedEpgOverXtream:
            value.preferUploadedEpgOverXtream ??
            currentSettings.preferUploadedEpgOverXtream ??
            false,
        epgViewMode:
            value.epgViewMode ?? currentSettings.epgViewMode ?? 'timeline',
        epgOffsetMinutes: normalizeEpgOffsetMinutes(
            value.epgOffsetMinutes ?? currentSettings.epgOffsetMinutes
        ),
        preferEpgIcons:
            value.preferEpgIcons ?? currentSettings.preferEpgIcons ?? false,
        overlayTitleMaxStreams: Number(value.overlayTitleMaxStreams ?? currentSettings.overlayTitleMaxStreams ?? 1),
        overlayTitleScanEnabled:
            value.overlayTitleScanEnabled ?? currentSettings.overlayTitleScanEnabled ?? false,
        overlayTitleScanOnStartup:
            value.overlayTitleScanOnStartup ?? currentSettings.overlayTitleScanOnStartup ?? true,
        overlayTitleScanIntervalMinutes:
            Number(value.overlayTitleScanIntervalMinutes ?? currentSettings.overlayTitleScanIntervalMinutes ?? 60),
        overlayTitleEpgHours:
            Number(value.overlayTitleEpgHours ?? currentSettings.overlayTitleEpgHours ?? 24),
        overlayTitleProfile:
            value.overlayTitleProfile ??
            currentSettings.overlayTitleProfile ??
            createDefaultOverlayTitleProfile(),
        trustedPrivateNetworkEpgUrls:
            currentSettings.trustedPrivateNetworkEpgUrls ?? [],
        trustedInsecureTlsHosts: currentSettings.trustedInsecureTlsHosts ?? [],
        tmdb: {
            enabled: value.tmdb?.enabled ?? DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: value.tmdb?.apiKey?.trim() ?? '',
        },
        // Not on the form: the parental lock section applies its changes
        // immediately (they gate on the PIN), so Save must not undo them.
        parentalLockEnabled: currentSettings.parentalLockEnabled === true,
        parentalLockRelockMinutes: normalizeParentalLockRelockMinutes(
            currentSettings.parentalLockRelockMinutes
        ),
    };
}

function normalizeExternalPlayerPath(
    playerPath: string | null | undefined
): string {
    return playerPath?.trim() ?? '';
}
