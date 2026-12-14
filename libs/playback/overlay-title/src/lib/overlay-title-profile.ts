/**
 * Profile describing where and how to read a burned-in on-screen title from
 * a video frame. Geometry and tuning live here; the processing pipeline in
 * this library is profile-agnostic, so supporting a provider that draws its
 * title elsewhere (or in another style) is a new profile, not new code.
 */
export interface OverlayTitleCrop {
    /** Left edge of the crop, as a fraction of frame width. */
    readonly xFrac: number;
    /** Top edge of the crop, as a fraction of frame height. */
    readonly yFrac: number;
    /** Crop width, as a fraction of frame width. */
    readonly wFrac: number;
    /** Crop height, as a fraction of frame height. */
    readonly hFrac: number;
}

export interface OverlayTitleProfile {
    readonly id: string;
    readonly crop: OverlayTitleCrop;
    /** Upscale factor applied to the cropped band before OCR. */
    readonly scale: number;
    /** Adaptive binarization: local-mean window and brightness delta. */
    readonly binarize: { readonly window: number; readonly delta: number };
    readonly filters: {
        /** Minimum word height, as a ratio of the tallest kept word. */
        readonly minHeightRatio: number;
        /** Minimum OCR word confidence. */
        readonly minConfidence: number;
    };
    /** Stability rule: identical text required on this many grabs. */
    readonly stability: {
        readonly grabs: number;
        readonly grabDelayMs: number;
        readonly minAgree: number;
    };
}

/**
 * Profile proven by the capture spike (2026-12-11) against lower-left
 * overlay titles: a narrow left band two lines tall, 3x upscale, adaptive
 * binarization, then height/confidence filtering and a 2-of-3 stability vote.
 */
export const LOWER_LEFT_BAND_PROFILE: OverlayTitleProfile = {
    id: 'lower-left-band',
    crop: { xFrac: 0, yFrac: 0.08, wFrac: 0.175, hFrac: 0.2 },
    scale: 3,
    binarize: { window: 31, delta: 12 },
    filters: { minHeightRatio: 0.5, minConfidence: 60 },
    stability: { grabs: 3, grabDelayMs: 2000, minAgree: 2 },
};

/**
 * Wider fallback for channels whose overlay position or alignment differs;
 * the word filters remove whatever scene content enters the band.
 */
export const WIDE_LOWER_BAND_PROFILE: OverlayTitleProfile = {
    ...LOWER_LEFT_BAND_PROFILE,
    id: 'wide-lower-band',
    crop: { xFrac: 0, yFrac: 0.05, wFrac: 0.5, hFrac: 0.28 },
};

export const DEFAULT_OVERLAY_TITLE_PROFILES: readonly OverlayTitleProfile[] = [
    LOWER_LEFT_BAND_PROFILE,
    WIDE_LOWER_BAND_PROFILE,
];
