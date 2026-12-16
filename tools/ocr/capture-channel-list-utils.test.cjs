const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadChannels, parseArgs, safeFileName } = require('./capture-channel-list-utils.cjs');

test('parses harness options without exposing stream values', () => {
    assert.deepEqual(parseArgs(['--input', 'channels.json', '--full', '--timeout', '12000']), {
        input: 'channels.json',
        output: 'dist/ocr-capture-results',
        profile: undefined,
        crop: undefined,
        lines: 1,
        timeout: 12000,
        full: true,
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
