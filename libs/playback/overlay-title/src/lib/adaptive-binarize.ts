/** A single-channel (grayscale) frame, row-major. */
export interface GrayFrame {
    readonly data: Uint8ClampedArray | Uint8Array;
    readonly width: number;
    readonly height: number;
}

/**
 * Adaptive binarization: keep pixels brighter than their local mean plus a
 * small delta. The overlay title is always brighter than the scene behind it
 * (dim gray on black in dark scenes, white on gray in bright ones), so one
 * polarity rule covers both — unlike a global threshold, which bright scene
 * content floods.
 */
export function binarizeFrame(
    frame: GrayFrame,
    options: { window: number; delta: number },
): GrayFrame {
    const { width, height, data } = frame;
    const half = options.window >> 1;
    const delta = options.delta;

    const integral = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) {
        let rowSum = 0;
        for (let x = 0; x < width; x++) {
            rowSum += data[y * width + x];
            integral[(y + 1) * (width + 1) + (x + 1)] =
                integral[y * (width + 1) + (x + 1)] + rowSum;
        }
    }

    const localMean = (x: number, y: number): number => {
        const x0 = Math.max(0, x - half);
        const y0 = Math.max(0, y - half);
        const x1 = Math.min(width, x + half + 1);
        const y1 = Math.min(height, y + half + 1);
        const sum =
            integral[y1 * (width + 1) + x1] -
            integral[y0 * (width + 1) + x1] -
            integral[y1 * (width + 1) + x0] +
            integral[y0 * (width + 1) + x0];
        return sum / ((x1 - x0) * (y1 - y0));
    };

    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            out[y * width + x] =
                data[y * width + x] > localMean(x, y) + delta ? 255 : 0;
        }
    }
    return { data: out, width, height };
}

/** Averages an RGBA buffer (e.g. a canvas frame) down to grayscale. */
export function toGrayFrame(
    rgba: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
): GrayFrame {
    const gray = new Uint8ClampedArray(width * height);
    for (let i = 0; i < width * height; i++) {
        gray[i] = Math.round(
            0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2],
        );
    }
    return { data: gray, width, height };
}
