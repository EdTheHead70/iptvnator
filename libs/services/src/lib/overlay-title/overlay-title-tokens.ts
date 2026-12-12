import { InjectionToken } from '@angular/core';
import {
    type TitleCaptureTarget,
    type OverlayTitleScanChannel,
} from '@iptvnator/shared/interfaces';

/**
 * The scan's persisted settings, read fresh on every tick: whether the scan
 * is opted in, the validated-at-use crop profile, and the per-playlist group
 * scoping (playlist id → group titles; an empty record or missing entry
 * means "every group"). One token instead of three keeps the static footprint
 * in the shell small; the shell binds it to the settings store so the
 * scheduler module imports no settings code.
 */
export interface OverlayTitleScanSettings {
    readonly enabled: boolean;
    readonly epgEnabled?: boolean;
    readonly profile: unknown;
    readonly targets?: readonly TitleCaptureTarget[];
}

export const SCAN_SETTINGS_PROVIDER = new InjectionToken<
    () => OverlayTitleScanSettings
>('OVERLAY_TITLE_SCAN_SETTINGS_PROVIDER', {
    providedIn: 'root',
    factory: () => () => ({ enabled: false, profile: null, targets: [] }),
});

/** Resolve fresh coordinates for one selection immediately before capture. */
export const RESOLVE_TITLE_CAPTURE = new InjectionToken<
    (target: TitleCaptureTarget) => Promise<OverlayTitleScanChannel | null>
>('RESOLVE_TITLE_CAPTURE', {
    providedIn: 'root',
    factory: () => async () => null,
});

/** The lazy scheduler registers here without a static import from settings. */
export const TITLE_CAPTURE_SCHEDULER = new InjectionToken<{
    current: {
        runNow(): Promise<void>;
        readonly scanning?: () => boolean;
        stopScanPass(): void;
    } | null;
}>('TITLE_CAPTURE_SCHEDULER', {
    providedIn: 'root',
    factory: () => ({ current: null }),
});
