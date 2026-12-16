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
});
