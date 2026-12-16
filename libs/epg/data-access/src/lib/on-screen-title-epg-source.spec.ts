import {
    normalizeOverlayTitleScanInterval,
    shouldRunOverlayTitleScanOnStartup,
} from '@iptvnator/shared/interfaces';
import { ON_SCREEN_TITLE_EPG_SOURCE } from './on-screen-title-epg-source';

describe('ON_SCREEN_TITLE_EPG_SOURCE', () => {
    it('stays disabled without capture targets', () => {
        expect(
            ON_SCREEN_TITLE_EPG_SOURCE.isEnabled({
                overlayTitleCaptureTargets: [],
            })
        ).toBe(false);
    });

    it('activates only when at least one channel is configured', () => {
        expect(
            ON_SCREEN_TITLE_EPG_SOURCE.isEnabled({
                overlayTitleCaptureTargets: ['playlist/channel'],
            })
        ).toBe(true);
    });

    it('normalizes scheduler settings at the shared boundary', () => {
        expect(normalizeOverlayTitleScanInterval(2)).toBe(5);
        expect(normalizeOverlayTitleScanInterval(60.4)).toBe(60);
        expect(normalizeOverlayTitleScanInterval('invalid')).toBe(60);
        expect(shouldRunOverlayTitleScanOnStartup(undefined)).toBe(true);
        expect(shouldRunOverlayTitleScanOnStartup(false)).toBe(false);
    });
});
