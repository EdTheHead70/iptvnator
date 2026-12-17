import type { CapturedFrame } from './overlay-capture-window';
import type { PlayingFrame } from './overlay-stream-budget';

interface Profile {
    crop: { xFrac: number; yFrac: number; wFrac: number; hFrac: number };
    scale: number;
    stability: { grabs: number; grabDelayMs: number };
}

/** Sample native MPV pixels using the same fractional band as the capture page. */
export async function playingFrames(
    read: PlayingFrame,
    profile: Profile,
    full: boolean,
    signal?: AbortSignal
) {
    const frames: CapturedFrame[] = [];
    for (let i = 0; i < (full ? 1 : profile.stability.grabs); i++) {
        if (i)
            await new Promise((resolve) =>
                setTimeout(resolve, profile.stability.grabDelayMs)
            );
        signal?.throwIfAborted();
        const source = await read();
        signal?.throwIfAborted();
        if (!source)
            throw new Error(
                'No decoded frame available. Wait for the channel to play and retry.'
            );
        if (full) return [source];
        const { crop, scale } = profile;
        const x = Math.round(crop.xFrac * source.width);
        const y = Math.round(crop.yFrac * source.height);
        const width = Math.round(crop.wFrac * source.width * scale);
        const height = Math.round(crop.hFrac * source.height * scale);
        if (
            x < 0 ||
            y < 0 ||
            scale <= 0 ||
            width < 3 ||
            height < 3 ||
            width * height > 16777216
        ) {
            throw new Error('Invalid title capture area.');
        }
        const data = new Uint8ClampedArray(width * height * 4);
        for (let row = 0; row < height; row++) {
            const sy = y + Math.floor(row / scale);
            if (sy >= source.height) break;
            for (let col = 0; col < width; col++) {
                const sx = x + Math.floor(col / scale);
                if (sx >= source.width) break;
                const offset = (sy * source.width + sx) * 4;
                data.set(
                    source.data.subarray(offset, offset + 4),
                    (row * width + col) * 4
                );
            }
        }
        frames.push({ data, width, height });
    }
    return frames;
}

export type NativeFrameReader = {
    (id: string): number;
    (
        id: string,
        token: number
    ): (Omit<CapturedFrame, 'data'> & { data: Uint8Array }) | null | undefined;
};

export function mpvFrame(id: string, capture: NativeFrameReader): PlayingFrame {
    return async () => {
        const token = capture(id);
        for (let i = 0; i < 100; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            const result = capture(id, token);
            if (result === null) return;
            if (result)
                return {
                    ...result,
                    data: new Uint8ClampedArray(
                        result.data.buffer,
                        result.data.byteOffset,
                        result.data.length
                    ),
                };
        }
        return;
    };
}
