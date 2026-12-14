import { binarizeFrame, toGrayFrame } from './adaptive-binarize';

function frameFromRows(rows: number[][]): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
} {
    const height = rows.length;
    const width = rows[0].length;
    const data = new Uint8ClampedArray(width * height);
    rows.forEach((row, y) => row.forEach((v, x) => (data[y * width + x] = v)));
    return { data, width, height };
}

function textBlock(
    rows: number[][],
    at: { x: number; y: number; w: number; h: number },
    value: number,
): number[][] {
    const out = rows.map((r) => [...r]);
    for (let y = at.y; y < at.y + at.h; y++) {
        for (let x = at.x; x < at.x + at.w; x++) {
            out[y][x] = value;
        }
    }
    return out;
}

const blank = (v: number) => Array.from({ length: 40 }, () => Array(80).fill(v));

describe('binarizeFrame', () => {
    it('keeps text brighter than a dark scene', () => {
        // Dark scene: black background, dim gray title block.
        let rows = blank(5);
        rows = textBlock(rows, { x: 8, y: 15, w: 30, h: 6 }, 90);
        const frame = frameFromRows(rows);

        const result = binarizeFrame(frame, { window: 15, delta: 12 });

        // The title pixels survive; the background is blacked out.
        expect(result.data[17 * 80 + 10]).toBe(255);
        expect(result.data[2 * 80 + 2]).toBe(0);
        expect(result.data[35 * 80 + 60]).toBe(0);
    });

    it('keeps white text against a bright gray scene', () => {
        // Bright scene: mid-gray background, white title block (small delta).
        let rows = blank(190);
        rows = textBlock(rows, { x: 8, y: 15, w: 30, h: 6 }, 240);
        const frame = frameFromRows(rows);

        const result = binarizeFrame(frame, { window: 15, delta: 12 });

        expect(result.data[17 * 80 + 10]).toBe(255);
        expect(result.data[2 * 80 + 2]).toBe(0);
        expect(result.data[35 * 80 + 60]).toBe(0);
    });

    it('does not keep pixels merely equal to their surroundings', () => {
        const rows = blank(120);
        const frame = frameFromRows(rows);

        const result = binarizeFrame(frame, { window: 15, delta: 12 });

        expect(result.data.every((v) => v === 0)).toBe(true);
    });
});

describe('toGrayFrame', () => {
    it('collapses RGBA to luminance', () => {
        const rgba = new Uint8ClampedArray([
            255, 255, 255, 255, // white
            0, 0, 0, 255, // black
            0, 255, 0, 255, // green
        ]);
        const frame = toGrayFrame(rgba, 3, 1);
        expect(frame.width).toBe(3);
        expect(frame.height).toBe(1);
        expect(frame.data[0]).toBe(255);
        expect(frame.data[1]).toBe(0);
        expect(Math.round(frame.data[2])).toBe(150);
    });
});
