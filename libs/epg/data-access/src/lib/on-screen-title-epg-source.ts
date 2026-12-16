import {
    SYNTHETIC_EPG_SOURCE_URL,
    type Settings,
} from '@iptvnator/shared/interfaces';

/**
 * The optional EPG source owned by the on-screen title capture feature.
 *
 * Keeping the activation rule here means the normal EPG service only knows
 * how to ask an optional source for its URL; capture-specific settings stay
 * out of the core source list and can be removed without changing imports.
 */
export const ON_SCREEN_TITLE_EPG_SOURCE = {
    url: SYNTHETIC_EPG_SOURCE_URL,
    isEnabled(settings: Pick<Settings, 'overlayTitleCaptureTargets'>): boolean {
        return (settings.overlayTitleCaptureTargets?.length ?? 0) > 0;
    },
} as const;

