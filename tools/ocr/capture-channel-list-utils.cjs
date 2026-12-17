const fs = require('node:fs');

function parseArgs(argv) {
    const values = {
        input: undefined,
        output: 'dist/ocr-capture-results',
        profile: undefined,
        crop: undefined,
        timeout: 90000,
        full: false,
        ffmpeg: false,
        keyframes: false,
        lines: 1,
        help: false,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--help' || arg === '-h') values.help = true;
        else if (arg === '--full') values.full = true;
        else if (arg === '--ffmpeg') values.ffmpeg = true;
        else if (arg === '--keyframes') values.keyframes = values.ffmpeg = true;
        else if (arg === '--lines') values.lines = Math.max(1, Math.min(4, Math.round(Number(argv[++index]))));
        else if (arg === '--input') values.input = argv[++index];
        else if (arg === '--output') values.output = argv[++index];
        else if (arg === '--profile') values.profile = argv[++index];
        else if (arg === '--crop') {
            const parts = String(argv[++index] ?? '').split(',').map(Number);
            if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
                throw new Error('--crop must be four fractions between 0 and 1: x,y,width,height');
            }
            values.crop = { xFrac: parts[0], yFrac: parts[1], wFrac: parts[2], hFrac: parts[3] };
        }
        else if (arg === '--timeout') values.timeout = Number(argv[++index]);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!Number.isFinite(values.timeout) || values.timeout < 1000) {
        throw new Error('--timeout must be at least 1000 milliseconds');
    }
    return values;
}

function loadChannels(filePath) {
    const source = fs.readFileSync(filePath, 'utf8').trim();
    let parsed;
    try {
        parsed = JSON.parse(source);
    } catch {
        parsed = source.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    }
    const channels = Array.isArray(parsed) ? parsed : parsed?.channels;
    if (!Array.isArray(channels) || channels.length === 0) {
        throw new Error('Input must be a non-empty JSON array or {"channels": [...]}');
    }
    return channels.map((channel, index) => {
        if (typeof channel === 'string') channel = { streamUrl: channel };
        if (!channel || typeof channel !== 'object') {
            throw new Error(`Channel ${index + 1} is not an object`);
        }
        if (typeof channel.streamUrl !== 'string' || !/^https?:\/\//i.test(channel.streamUrl)) {
            throw new Error(`Channel ${index + 1} needs an http(s) streamUrl`);
        }
        return {
            ...channel,
            channelKey: String(channel.channelKey ?? channel.displayName ?? `channel-${index + 1}`),
            displayName: String(channel.displayName ?? channel.channelKey ?? `Channel ${index + 1}`),
        };
    });
}

function safeFileName(value) {
    const result = String(value)
        .normalize('NFKD')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, 80);
    return result || 'channel';
}

async function retryFrameTimeout(request, onRetry) {
    const first = await request();
    if (first.error !== 'capture-frame-timeout') return first;
    onRetry();
    return request();
}

async function adaptivePng(grayscalePng) {
    const sharp = require('sharp');
    const source = sharp(grayscalePng).greyscale();
    const { data, info } = await source.clone().raw().toBuffer({ resolveWithObject: true });
    const background = await source.blur(16).raw().toBuffer();
    // Isolate bright lettering relative to the scene behind each pixel.
    const mask = data.map((value, i) => value - background[i] > 11 ? 0 : 255);
    return sharp(mask, { raw: info }).withMetadata({ density: 300 }).png().toBuffer();
}

function validYear(text) {
    return /^(?:19|20)\d{2}$/.test(text) && Number(text) <= new Date().getFullYear() + 1;
}

function agreedYear(lines) {
    const votes = new Map();
    for (const [line, variants] of lines.entries()) {
        for (const [variant, read] of Object.entries(variants)) {
            const matches = read?.text?.matchAll(/\(\s*((?:19|20)\d{2})\s*\)|\[\s*((?:19|20)\d{2})\s*\]/g);
            for (const match of matches ?? []) {
                const text = match[1] ?? match[2];
                if (!validYear(text)) continue;
                const group = votes.get(text) ?? new Map();
                if (!group.has(variant) || read.confidence > group.get(variant).confidence) {
                    group.set(variant, { text, confidence: read.confidence, line, variant });
                }
                votes.set(text, group);
            }
        }
    }
    const [first, second] = [...votes.values()].sort((a, b) => b.size - a.size);
    if (!first || first.size < 2 || first.size === second?.size) return;
    return [...first.values()].sort((a, b) => b.confidence - a.confidence)[0];
}

// Never use whole-title confidence as evidence for a small year label.
function verifiedYear(lines, digits) {
    const bracketed = agreedYear(lines);
    const reads = digits.filter(read => validYear(read.text) && read.confidence >= 60);
    if (!reads.length) return;
    const text = consensus(reads.map(read => read.text));
    if (!text || (bracketed && bracketed.text !== text)) return;
    if (!bracketed && reads.length < 2) return;
    return reads.filter(read => read.text === text).sort((a, b) => b.confidence - a.confidence)[0];
}

function consensus(values) {
    const counts = new Map();
    for (const value of values.filter(Boolean)) {
        const key = value.toUpperCase();
        const entry = counts.get(key) ?? { value, count: 0 };
        entry.count++;
        counts.set(key, entry);
    }
    const [best, next] = [...counts.values()].sort((a, b) => b.count - a.count);
    if (!best || best.count === next?.count || (values.length > 1 && best.count < 2)) return null;
    return best.value;
}

function titleCandidates(lines, year) {
    return Object.keys(lines[0] ?? {}).filter(variant => lines[0][variant]?.words).map(variant => {
        const text = lines.flatMap(line => line[variant]?.words ?? [])
            .filter(word => word.confidence >= 60 && /[\p{L}\p{N}]/u.test(word.text))
            .map(word => word.text.trim())
            .filter(token => !/^(?:\((?:19|20)\d{2}\)|\[(?:19|20)\d{2}\])$/.test(token) && token !== year)
            .join(' ');
        // A narrow year crop can include a few stray digits from another line.
        const hasDate = year || lines.some(line => /[([](?:19|20)\d{2}[)\]]/.test(line[variant]?.text));
        return hasDate && !/\p{L}/u.test(text) ? null : text;
    });
}

function readTitle(lines, year) {
    return consensus(titleCandidates(lines, year));
}

function combineFrames(frames) {
    // Keep minority reads when a frame is split between several variants.
    // Only select a complete phrase seen in more than one frame.
    const candidates = frames.map(frame => titleCandidates(frame.lines ?? [frame], frame.year?.text));
    const title = consensus(candidates.flat().filter(value => value && (frames.length === 1 ||
        candidates.filter(group => group.some(text => text?.toUpperCase() === value.toUpperCase())).length >= 2)));
    const year = consensus(frames.map(frame => validYear(frame.year?.text) ? frame.year.text : null));
    const combinedTitle = title && year ? title + ' (' + year + ')' : title;
    return { title, year, combinedTitle };
}

// Keep each batch independent in case the programme changes between grabs.
async function retryUnreadable(read, pause) {
    const first = await read(1);
    if (first.status !== 'captured' || first.title) return first;
    await pause();
    const retry = await read(2);
    const selected = retry.title || (!first.year && retry.year) ? retry : first;
    return { ...selected, selectedAttempt: selected === retry ? 2 : 1, attempts: [first, retry] };
}

module.exports = { loadChannels, parseArgs, safeFileName, retryFrameTimeout, agreedYear, verifiedYear, readTitle, combineFrames, adaptivePng, retryUnreadable };
