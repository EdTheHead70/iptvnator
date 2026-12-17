const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { retryUnreadable, verifiedYear } = require('./capture-channel-list-utils.cjs');

test('requires digit evidence and omits conflicting or weak years', () => {
    const word = { text: '(1998)', confidence: 99 };
    const lines = [{ a: word, b: word }];
    const digits = { text: '1998', confidence: 92 };
    assert.equal(verifiedYear(lines, []), undefined);
    assert.equal(verifiedYear(lines, [{ ...digits, confidence: 0 }]), undefined);
    assert.equal(verifiedYear(lines, [{ ...digits, text: '1999' }]), undefined);
    assert.equal(verifiedYear(lines, [digits]), digits);
    assert.equal(verifiedYear([], [digits]), undefined);
    assert.equal(verifiedYear([], [digits, { ...digits, confidence: 85 }]), digits);
});

test('allows next year but keeps the title alone for a later year', () => {
    const current = new Date().getFullYear();
    const future = String(current + 2);
    const read = { text: 'Sample (' + future + ') Story', confidence: 99 };
    read.words = read.text.split(' ').map(text => ({ text, confidence: 99 }));
    const frame = { a: read, b: read, year: { text: future, confidence: 99 } };
    assert.equal(agreedYear([frame]), undefined);
    assert.equal(verifiedYear([frame], [frame.year, frame.year]), undefined);
    assert.deepEqual(combineFrames([frame, frame]), {
        title: 'Sample Story', year: null, combinedTitle: 'Sample Story',
    });
    const next = { text: String(current + 1), confidence: 90 };
    assert.equal(verifiedYear([], [next, next]), next);
    assert.equal(combineFrames([{ ...frame, year: next }]).combinedTitle, 'Sample Story (' + next.text + ')');
});
const { loadChannels, parseArgs, safeFileName, agreedYear, combineFrames, adaptivePng } = require('./capture-channel-list-utils.cjs');

test('adaptive OCR isolates bright strokes on dark and light backgrounds', async () => {
    const sharp = require('sharp');
    const raw = { width: 256, height: 80, channels: 1 };
    const pixels = Buffer.alloc(raw.width * raw.height);
    for (let i = 0; i < pixels.length; i++) {
        const x = i % raw.width;
        pixels[i] = (x < 128 ? 30 : 180) + (x % 128 < 64 && x % 128 >= 60 ? 40 : 0);
    }
    const mask = sharp(await adaptivePng(await sharp(pixels, { raw }).png().toBuffer()));
    assert.equal((await mask.metadata()).density, 300);
    const data = await mask.greyscale().raw().toBuffer();
    assert.equal(data.length, pixels.length);
    for (const x of [62, 190]) {
        assert.equal(data[x], 0);
        assert.equal(data[x + 10], 255);
    }
});

test('combines a multiline phrase across variants and votes on the year separately', () => {
    const read = text => ({ words: [{ text, confidence: 95 }, { text: 'noise', confidence: 20 }] });
    const first = read('SAMPLE (1998)');
    const second = read('STORY');
    const frame = { lines: [{ a: first, b: first }, { a: second, b: second }], year: { text: '1998' } };
    first.words = [{ text: 'SAMPLE', confidence: 96 }, { text: '(1998)', confidence: 91 }];
    const other = { grayscale: read('SAMPLE STORY'), contrast: read('OTHER'), year: { text: '1999' } };
    assert.equal(combineFrames([frame, other, { year: frame.year }]).combinedTitle, 'SAMPLE STORY (1998)');
    assert.equal(combineFrames([frame, other]).combinedTitle, 'SAMPLE STORY');
    assert.equal(combineFrames([frame, { grayscale: read('OTHER') }]).title, null);
});

test('keeps the year alone when the crop contains just a date and stray digits', () => {
    const read = { words: [{ text: '(1998)', confidence: 92 }, { text: '11', confidence: 82 }] };
    const frame = { grayscale: read, contrast: read, year: { text: '1998' } };
    assert.deepEqual(combineFrames([frame, frame]), { title: null, year: '1998', combinedTitle: null });
});

test('recovers a bracketed year with trailing noise from distinct variants', () => {
    const lines = [{ grayscale: { text: '(1998) 12', confidence: 80 },
        inverted: { text: '[1998] ab', confidence: 52 }, year: null }];
    assert.deepEqual(agreedYear(lines), { text: '1998', confidence: 80, line: 0, variant: 'grayscale' });
});

test('leaves ambiguous, malformed or repeated single-variant reads to the digit search', () => {
    const a = { text: '(2001)', confidence: 85 };
    const b = { text: '(2002)', confidence: 88 };
    assert.equal(agreedYear([{ a }, { a }]), undefined);
    assert.equal(agreedYear([{ a, b, c: a, d: b }]), undefined);
    assert.equal(agreedYear([{ a, b: { text: '(20012)' } }]), undefined);
});

test('parses harness options without exposing stream values', () => {
    assert.deepEqual(parseArgs(['--input', 'channels.json', '--full', '--timeout', '12000']), {
        input: 'channels.json',
        output: 'dist/ocr-capture-results',
        profile: undefined,
        crop: undefined,
        lines: 1,
        timeout: 12000,
        full: true,
        ffmpeg: false,
        keyframes: false,
        help: false,
    });
});

test('normalizes channel names for result paths', () => {
    assert.equal(safeFileName('../Movie: A/B (2026)'), 'Movie-A-B-2026');
    assert.equal(safeFileName('...'), 'channel');
});

test('loads one stream URL per line', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-harness-')), 'channels.txt');
    fs.writeFileSync(file, '# comments are allowed\nhttps://example.test/one\n\nhttps://example.test/two\n');
    assert.deepEqual(loadChannels(file).map((channel) => channel.streamUrl), [
        'https://example.test/one',
        'https://example.test/two',
    ]);
});

test('parses a fractional crop area', () => {
    assert.deepEqual(parseArgs(['--crop', '0.1,0.2,0.3,0.4']).crop, {
        xFrac: 0.1,
        yFrac: 0.2,
        wFrac: 0.3,
        hFrac: 0.4,
    });
});
const { retryFrameTimeout } = require('./capture-channel-list-utils.cjs');

test('retries a decoder timeout once and leaves other failures alone', async () => {
    for (const [error, calls] of [['capture-frame-timeout', 2], ['capture-access-denied', 1]]) {
        let attempts = 0;
        let retries = 0;
        const result = await retryFrameTimeout(async () => {
            attempts++;
            return { error };
        }, () => retries++);
        assert.equal(result.error, error);
        assert.equal(attempts, calls);
        assert.equal(retries, calls - 1);
    }
});
test('splits successive PNG frames and extracts the scaled title area', async () => {
    const { PNG } = require('pngjs');
    const { readFrames } = require('./capture-ts.cjs');
    const images = [80, 140].map(value => {
        const png = new PNG({ width: 20, height: 10 });
        png.data.fill(value);
        for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255;
        return PNG.sync.write(png);
    });
    const { frames, full } = await readFrames(Buffer.concat(images), {
        crop: { xFrac: 0.25, yFrac: 0, wFrac: 0.5, hFrac: 0.5 },
        scale: 2,
    });
    assert.equal(full.width, 20);
    assert.deepEqual(frames.map(f => [f.width, f.height, f.data[0]]),
        [[20, 10, 80], [20, 10, 140]]);
});
test('samples three native I-frames and enhances only their crops', async (t) => {
    const { spawnSync } = require('node:child_process');
    const { createServer } = require('node:http');
    const { captureTs, enhance } = require('./capture-ts.cjs');
    const args = parseArgs(['--keyframes']);
    assert.ok(args.ffmpeg && args.keyframes);
    const video = spawnSync('ffmpeg', [
        '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25',
        '-t', '2', '-c:v', 'mpeg2video', '-g', '15', '-f', 'mpegts', 'pipe:1',
    ]);
    if (video.error?.code === 'ENOENT') return t.skip('FFmpeg unavailable');
    assert.equal(video.status, 0, video.stderr.toString());
    const server = createServer((req, res) => res.end(video.stdout));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const result = await captureTs(`http://127.0.0.1:${server.address().port}/`, {
        crop: { xFrac: 0, yFrac: 0, wFrac: 0.5, hFrac: 0.25 },
        scale: 3, stability: { grabs: 3, grabDelayMs: 250 },
    }, 10000, true);
    assert.equal(result.error, undefined);
    assert.equal(result.frames.length, 3);
    assert.deepEqual([result.full.width, result.full.height], [320, 180]);
    const crop = enhance(result.frames[0]);
    assert.deepEqual([crop.width, crop.height], [480, 135]);
});
test('retries a year-only read once without carrying the year to a new title', async () => {
    const first = { status: 'captured', title: null, year: '1998' };
    const next = { status: 'captured', title: 'Sample', year: null };
    const events = [];
    const result = await retryUnreadable(i => {
        events.push(i);
        return i === 1 ? first : next;
    }, () => events.push('pause'));
    assert.deepEqual(events, [1, 'pause', 2]);
    assert.deepEqual(result.attempts, [first, next]);
    assert.equal(result.selectedAttempt, 2);
    assert.equal(result.year, null);
    assert.equal(result.title, next.title);
});

test('does not retry a recognized title or a capture failure', async () => {
    for (const result of [{ status: 'captured', title: 'Sample' }, { status: 'failed' }]) {
        assert.equal(await retryUnreadable(() => result, assert.fail), result);
    }
});

test('stops after two misses and retains the first capture on retry failure', async () => {
    for (const status of ['captured', 'failed']) {
        let calls = 0;
        const result = await retryUnreadable(() => ({
            status: ++calls === 1 ? 'captured' : status,
        }), () => {});
        assert.equal(calls, 2);
        assert.equal(result.selectedAttempt, 1);
        assert.equal(result.status, 'captured');
    }
});
