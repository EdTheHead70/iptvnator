const fs = require('node:fs');

function parseArgs(argv) {
    const values = {
        input: undefined,
        output: 'dist/ocr-capture-results',
        profile: undefined,
        crop: undefined,
        timeout: 90000,
        full: false,
        lines: 1,
        help: false,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--help' || arg === '-h') values.help = true;
        else if (arg === '--full') values.full = true;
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

module.exports = { loadChannels, parseArgs, safeFileName };
