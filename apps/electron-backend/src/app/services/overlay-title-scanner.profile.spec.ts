/**
 * Profile validation for the renderer-supplied crop profile: the value is
 * persisted by the configurator and reaches the main process unvalidated.
 */
import { LOWER_LEFT_BAND_PROFILE } from '@iptvnator/playback/overlay-title';
import { resolveProfile } from './overlay-title-scanner.service';

describe('resolveProfile', () => {
    it('accepts a valid crop geometry and scale', () => {
        const profile = resolveProfile(
            {
                crop: { xFrac: 0.1, yFrac: 0.2, wFrac: 0.3, hFrac: 0.25 },
                scale: 4,
            },
            LOWER_LEFT_BAND_PROFILE,
        );
        expect(profile.crop).toEqual({
            xFrac: 0.1,
            yFrac: 0.2,
            wFrac: 0.3,
            hFrac: 0.25,
        });
        expect(profile.scale).toBe(4);
        // Filters and stability stay at the shipped defaults.
        expect(profile.filters).toEqual(LOWER_LEFT_BAND_PROFILE.filters);
        expect(profile.stability).toEqual(LOWER_LEFT_BAND_PROFILE.stability);
    });

    it('falls back to the default on non-numeric or out-of-range values', () => {
        expect(resolveProfile(null, LOWER_LEFT_BAND_PROFILE)).toBe(
            LOWER_LEFT_BAND_PROFILE
        );
        expect(
            resolveProfile(
                { crop: { xFrac: NaN, yFrac: 0, wFrac: 0.1, hFrac: 0.1 } },
                LOWER_LEFT_BAND_PROFILE
            )
        ).toBe(LOWER_LEFT_BAND_PROFILE);
        // A crop extending past the frame edge is rejected outright.
        expect(
            resolveProfile(
                { crop: { xFrac: 0.8, yFrac: 0, wFrac: 0.5, hFrac: 0.1 } },
                LOWER_LEFT_BAND_PROFILE
            )
        ).toBe(LOWER_LEFT_BAND_PROFILE);
        // An out-of-range scale falls back, but valid geometry survives.
        expect(
            resolveProfile(
                {
                    crop: { xFrac: 0, yFrac: 0, wFrac: 0.1, hFrac: 0.1 },
                    scale: 99,
                },
                LOWER_LEFT_BAND_PROFILE
            )
        ).toMatchObject({
            crop: { xFrac: 0, yFrac: 0, wFrac: 0.1, hFrac: 0.1 },
            scale: LOWER_LEFT_BAND_PROFILE.scale,
        });
    });
});
