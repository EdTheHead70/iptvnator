const { spawn, spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream');
const { PNG } = require('pngjs');
const sharp = require('sharp');

// Feed only transport stream bytes to FFmpeg. Keep URLs out of argv and logs.
async function captureTs(url, profile, timeout, keyframes = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let child;
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok || !response.body) return { error: 'fallback-http-failed' };
        const { grabs, grabDelayMs } = profile.stability;
        const count = Math.max(1, Math.min(5, Math.round(grabs)));
        const delay = Math.max(40, Math.min(2000, grabDelayMs));
        child = spawn('ffmpeg', [
            '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', 'mpegts',
            '-i', 'pipe:0', '-an', '-vf',
            'yadif=mode=send_frame:deint=interlaced,' +
                (keyframes ? "select='eq(pict_type,I)'" : 'fps=1000/' + delay),
            '-fps_mode', 'vfr',
            '-frames:v', String(count), '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
        ], { signal: controller.signal, stdio: ['pipe', 'pipe', 'ignore'] });
        const chunks = [];
        let size = 0;
        const done = new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('close', resolve);
        });
        child.stdout.on('data', chunk => {
            size += chunk.length;
            if (size > 128 * 1024 * 1024) controller.abort();
            else chunks.push(chunk);
        });
        pipeline(response.body, child.stdin, () => {});
        if (await done !== 0) return { error: 'fallback-decode-failed' };
        return await readFrames(Buffer.concat(chunks), profile);
    } catch (error) {
        return { error: error.code === 'ENOENT' ? 'ffmpeg-unavailable' :
            controller.signal.aborted ? 'fallback-timeout' : 'fallback-failed' };
    } finally {
        clearTimeout(timer);
        controller.abort();
    }
}

async function readFrames(buffer, { crop, scale }) {
    const frames = [];
    let full;
    let offset = 0;
    while (offset < buffer.length) {
        const start = offset;
        offset += 8;
        // Walk PNG chunks so compressed pixels cannot be mistaken for a delimiter.
        while (true) {
            const length = buffer.readUInt32BE(offset);
            const type = buffer.toString('ascii', offset + 4, offset + 8);
            offset += length + 12;
            if (type === 'IEND') break;
        }
        const image = buffer.subarray(start, offset);
        full ??= PNG.sync.read(image);
        const { width, height } = full;
        const { xFrac, yFrac, wFrac, hFrac } = crop;
        const region = {
            left: Math.round(width * xFrac), top: Math.round(height * yFrac),
            width: Math.round(width * wFrac), height: Math.round(height * hFrac),
        };
        const band = await sharp(image).extract(region).resize(Math.round(width * wFrac * scale), Math.round(height * hFrac * scale),
            { kernel: 'nearest', fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        frames.push({ data: band.data, width: band.info.width, height: band.info.height, image, region });
    }
    return frames.length ? { frames, full } : { error: 'fallback-empty' };
}

function enhance({ image, region, width, height }) {
    const filter = [
        `crop=${region.width}:${region.height}:${region.left}:${region.top}`,
        `scale=${width}:${height}:flags=lanczos`,
        'format=gray', 'eq=contrast=1.2', 'unsharp=5:5:0.5',
    ].join(',');
    const result = spawnSync('ffmpeg', [
        '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0',
        '-vf', filter, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
    ], { input: image, timeout: 10000, maxBuffer: 32 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('FFmpeg crop enhancement failed');
    return PNG.sync.read(result.stdout);
}

module.exports = { captureTs, readFrames, enhance };
