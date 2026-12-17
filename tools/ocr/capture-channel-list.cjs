#!/usr/bin/env node
/*
 * Standalone OCR tuning harness. Build the capture page first, then run:
 *
 *   pnpm run ocr:capture-list -- --input ./channels.json --full
 *
 * The input can be a plain text file with one stream URL per line, or an array
 * (or { channels: [] }) of channel objects containing streamUrl. Object fields
 * such as headers, displayName, and profile are optional. Results and the
 * exact OCR images are written to the output directory; credentials and stream
 * URLs are never logged.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { PNG } = require('pngjs');
const { createWorker } = require('tesseract.js');
const { retryUnreadable } = require('./capture-channel-list-utils.cjs');
const { loadChannels, parseArgs, safeFileName, retryFrameTimeout, verifiedYear, readTitle, combineFrames, adaptivePng } = require('./capture-channel-list-utils.cjs');

const REQUEST_CHANNEL = 'OVERLAY_CAPTURE_REQUEST';
const RESPONSE_CHANNEL = 'OVERLAY_CAPTURE_FRAMES';
const DEFAULT_PROFILE = {
    id: 'harness',
    crop: { xFrac: 0.22, yFrac: 0.08, wFrac: 0.55, hFrac: 0.12 },
    scale: 3,
    stability: { grabs: 3, grabDelayMs: 250 },
};

function help() {
    console.log(`Usage: pnpm run ocr:capture-list -- --input channels.json [options]

Options:
  --input FILE       Stream URL list or JSON channel array (required)
  --ffmpeg           Use FFmpeg first for plain HTTP(S) MPEG-TS streams
  --keyframes        Use FFmpeg and sample I-frames only
  --output DIR       Result directory (default: dist/ocr-capture-results)
  --profile FILE     JSON capture profile override
  --crop X,Y,W,H     Crop fractions (0..1), e.g. 0.05,0.05,0.4,0.15
  --full             Also save a native-resolution full-frame PNG per channel
  --lines N          Read N horizontal lines separately with single-line OCR
  --timeout MS       Capture timeout (default: 90000)
  --help             Show this help

Each line in a text input is a stream URL. JSON channels may also include
channelKey, displayName, headers, userAgent, referer, origin, and profile.
The stream URL is never written to the log or result JSON.

Each frame gets a separate digits-only year check. Unverified years and
years beyond next year are omitted from combinedTitle. A missing title
triggers one fresh capture after two seconds. Retry images go in retry/.`);
}

function profileFor(channel, profileOverride, cropOverride) {
    const source = { ...DEFAULT_PROFILE, ...(profileOverride ?? {}), ...(channel.profile ?? {}) };
    const titleRegion = source.regions?.title;
    return {
        id: typeof source.id === 'string' ? source.id : 'harness',
        crop: { ...DEFAULT_PROFILE.crop, ...(titleRegion ?? source.crop ?? {}), ...(cropOverride ?? {}) },
        scale: Number.isFinite(source.scale) ? Math.max(1, Math.min(10, source.scale)) : 3,
        stability: { ...DEFAULT_PROFILE.stability, ...(source.stability ?? {}) },
    };
}

function installHeaders(contents, channel) {
    const allowed = new Set(['user-agent', 'referer', 'origin', 'cookie', 'authorization']);
    const headers = {};
    for (const [name, value] of Object.entries({
        ...(channel.headers ?? {}),
        ...(channel.userAgent ? { 'User-Agent': channel.userAgent } : {}),
        ...(channel.referer ? { Referer: channel.referer } : {}),
        ...(channel.origin ? { Origin: channel.origin } : {}),
    })) {
        if (allowed.has(name.toLowerCase()) && typeof value === 'string' && !/[\u0000-\u001f\u007f]/.test(value)) headers[name] = value;
    }
    const sourceOrigin = new URL(channel.streamUrl).origin;
    const webRequest = contents.session.webRequest;
    webRequest.onBeforeSendHeaders((details, callback) => {
        const outgoing = { ...details.requestHeaders };
        if (details.webContentsId === contents.id && new URL(details.url).origin === sourceOrigin) {
            for (const [name, value] of Object.entries(headers)) {
                for (const oldName of Object.keys(outgoing)) if (oldName.toLowerCase() === name.toLowerCase()) delete outgoing[oldName];
                outgoing[name] = value;
            }
        }
        callback({ requestHeaders: outgoing });
    });
    webRequest.onHeadersReceived((details, callback) => {
        const responseHeaders = { ...details.responseHeaders };
        if (details.webContentsId === contents.id && /^https?:/.test(details.url)) {
            for (const name of Object.keys(responseHeaders)) if (name.toLowerCase() === 'access-control-allow-origin') delete responseHeaders[name];
            responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        }
        callback({ responseHeaders });
    });
    return () => {
        webRequest.onBeforeSendHeaders(null);
        webRequest.onHeadersReceived(null);
    };
}

function capture(contents, channel, profile, mode, timeout) {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const clearHeaders = installHeaders(contents, channel);
    return new Promise((resolve) => {
        const timer = setTimeout(() => finish({ error: 'capture-timeout' }), timeout);
        const finish = (result) => {
            clearTimeout(timer);
            clearHeaders();
            ipcMain.removeListener(RESPONSE_CHANNEL, onReply);
            resolve(result);
        };
        const onReply = (_event, reply) => {
            if (reply?.requestId !== requestId) return;
            finish(reply?.error ? { error: String(reply.error) } : { frames: reply.frames ?? [] });
        };
        ipcMain.on(RESPONSE_CHANNEL, onReply);
        try {
            contents.send(REQUEST_CHANNEL, { requestId, streamUrl: channel.streamUrl, profile, mode });
        } catch {
            finish({ error: 'capture-send-failed' });
        }
    });
}

function frameBuffer(frame) {
    const data = Buffer.from(frame.data.buffer ?? frame.data, frame.data.byteOffset ?? 0, frame.data.byteLength ?? frame.data.length);
    return { data, width: frame.width, height: frame.height };
}

function pngFor(frame, transform) {
    const source = frameBuffer(frame);
    const png = new PNG({ width: source.width, height: source.height });
    for (let index = 0; index < source.width * source.height; index += 1) {
        const offset = index * 4;
        const red = source.data[offset] ?? 0;
        const green = source.data[offset + 1] ?? red;
        const blue = source.data[offset + 2] ?? red;
        const value = transform(red, green, blue);
        png.data[offset] = value;
        png.data[offset + 1] = value;
        png.data[offset + 2] = value;
        png.data[offset + 3] = 255;
    }
    return PNG.sync.write(png);
}

const luminance = (r, g, b) => Math.round(0.299 * r + 0.587 * g + 0.114 * b);
const variants = {
    grayscale: (r, g, b) => luminance(r, g, b),
    threshold: (r, g, b) => (luminance(r, g, b) >= 145 ? 255 : 0),
    threshold90: (r, g, b) => (luminance(r, g, b) >= 90 ? 255 : 0),
    inverted: (r, g, b) => 255 - luminance(r, g, b),
    contrast: (r, g, b) => Math.max(0, Math.min(255, (luminance(r, g, b) - 96) * 2.2)),
};

async function recognizeAll(worker, images, pageMode = '6') {
    await worker.setParameters({ tessedit_pageseg_mode: pageMode, preserve_interword_spaces: '1', tessedit_char_whitelist: '' });
    const result = {};
    for (const [name, image] of Object.entries(images)) {
        const recognized = await worker.recognize(image, {}, { blocks: true });
        result[name] = {
            words: (recognized.data.blocks ?? []).flatMap(block =>
                block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line =>
                    line.words.map(({ text, confidence }) => ({ text, confidence }))
                ))
            ),
            text: String(recognized.data?.text ?? '').replace(/\s+/g, ' ').trim(),
            confidence: Number(recognized.data?.confidence ?? 0),
        };
    }
    return result;
}

function splitFrame(frame, count) {
    const source = frameBuffer(frame);
    const lines = [];
    for (let line = 0; line < count; line += 1) {
        const top = Math.floor((line * source.height) / count);
        const bottom = Math.floor(((line + 1) * source.height) / count);
        const data = new Uint8ClampedArray((bottom - top) * source.width * 4);
        for (let row = top; row < bottom; row += 1) {
            const from = row * source.width * 4;
            data.set(source.data.subarray(from, from + source.width * 4), (row - top) * source.width * 4);
        }
        lines.push({ data, width: source.width, height: bottom - top });
    }
    return lines;
}

function cropFrame(frame, x, y, width, height) {
    const source = frameBuffer(frame);
    const left = Math.max(0, Math.min(source.width - 1, x));
    const top = Math.max(0, Math.min(source.height - 1, y));
    const right = Math.max(left + 3, Math.min(source.width, x + width));
    const bottom = Math.max(top + 3, Math.min(source.height, y + height));
    const data = new Uint8ClampedArray((bottom - top) * (right - left) * 4);
    for (let row = top; row < bottom; row += 1) {
        const from = (row * source.width + left) * 4;
        data.set(source.data.subarray(from, from + (right - left) * 4), (row - top) * (right - left) * 4);
    }
    return { data, width: right - left, height: bottom - top };
}

async function findYear(worker, frame, lines, writeLog) {
    const source = frameBuffer(frame);
    const windowWidth = Math.max(90, Math.round(source.width * 0.3));
    const windowHeight = Math.max(36, Math.round(source.height * 0.58));
    const reads = [];
    const regions = new Map();
    await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '0123456789' });
    const last = Math.max(0, source.width - windowWidth);
    const step = Math.max(12, Math.round(source.width * 0.05));
    for (let offset = 0; offset < last + step; offset += step) {
        const x = Math.min(offset, last);
        const candidate = cropFrame(frame, x, 0, windowWidth, windowHeight);
        const { data } = await worker.recognize(pngFor(candidate, variants.grayscale), {}, { blocks: true });
        const words = (data.blocks ?? []).flatMap(block =>
            block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)));
        const matches = words.filter(word => /^(19|20)\d{2}$/.test(word.text.trim()));
        if (matches.length === 1) {
            const { text, confidence, bbox } = matches[0];
            reads.push({ text: text.trim(), confidence, candidate });
            if (bbox && bbox.x0 > 0 && bbox.x1 < candidate.width) {
                const left = x + bbox.x0;
                regions.set([left, bbox.y0, bbox.x1 - bbox.x0, bbox.y1].join(','), {
                    left, top: bbox.y0, width: bbox.x1 - bbox.x0, height: bbox.y1 - bbox.y0,
                });
            }
        }
    }
    // Brackets can drive digit confidence to zero. Re-read the interior of
    // each complete word at two insets without assuming a channel layout.
    await worker.setParameters({ tessedit_pageseg_mode: '7' });
    for (const { left, top, width, height } of regions.values()) {
        if (width < 20 || height < 6) continue;
        const padding = Math.round(height / 9);
        for (const inset of new Set([Math.round(width * 0.08), Math.round(width * 0.1)])) {
            const candidate = cropFrame(frame, left + inset, top - padding, width - 2 * inset, height + 2 * padding);
            const { data } = await worker.recognize(pngFor(candidate, variants.grayscale));
            const text = data.text.trim();
            if (/^(19|20)\d{2}$/.test(text)) reads.push({ text, confidence: data.confidence, candidate });
        }
    }
    writeLog({ message: 'Digits-only year candidates: ' + (reads.map(read =>
        read.text + ' [' + Math.round(read.confidence) + '%]').join(', ') || 'none') });
    return verifiedYear(lines, reads);
}

async function main() {
    const cliArgs = process.argv.slice(1).filter((value) => value !== '--');
    const args = parseArgs(cliArgs.filter((value) => !value.endsWith('capture-channel-list.cjs')));
    if (args.help) {
        help();
        app.quit();
        return;
    }
    if (!args.input) throw new Error('--input is required');
    const channels = loadChannels(args.input);
    const profileOverride = args.profile ? JSON.parse(fs.readFileSync(args.profile, 'utf8')) : undefined;
    fs.mkdirSync(args.output, { recursive: true });
    const log = [];
    const startedAt = new Date().toISOString();
    const writeLog = (entry) => {
        const line = { at: new Date().toISOString(), ...entry };
        log.push(line);
        console.log(`[ocr-harness] ${line.message}`);
        fs.writeFileSync(path.join(args.output, 'run.json'), JSON.stringify({ startedAt, entries: log }, null, 2));
    };
    const localTrainedData = path.resolve('eng.traineddata');
    const tessdata = process.env.IPTVNATOR_TESSDATA_DIR || (fs.existsSync(localTrainedData) ? path.dirname(localTrainedData) : undefined);
    const worker = await createWorker('eng', 1, tessdata ? { langPath: tessdata, gzip: false, cacheMethod: 'none' } : undefined);
    // The title overlays under test are commonly two lines. Block mode keeps
    // both lines together; the harness still records every preprocessing pass.
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const partition = `ocr-harness-${Date.now()}`;
    const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, partition, contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.resolve('dist/apps/electron-backend/overlay-capture/preload.js') } });
    await window.loadFile(path.resolve('dist/apps/electron-backend/overlay-capture/index.html'));
    const results = [];
    try {
        for (let index = 0; index < channels.length; index += 1) {
            const channel = channels[index];
            const slug = `${String(index + 1).padStart(3, '0')}-${safeFileName(channel.displayName)}`;
            const channelDir = path.join(args.output, slug);
            const profile = profileFor(channel, profileOverride, args.crop);
            writeLog({ channel: channel.displayName, message: `${index + 1}/${channels.length} starting` });
            writeLog({ channel: channel.displayName, message: `crop x=${profile.crop.xFrac} y=${profile.crop.yFrac} width=${profile.crop.wFrac} height=${profile.crop.hFrac}` });
            const grab = (mode) => retryFrameTimeout(
                () => capture(window.webContents, channel, profile, mode, args.timeout),
                () => writeLog({ channel: channel.displayName, message: `${mode}: capture-frame-timeout after 15s, retrying once` }),
            );
            const plainTs = !Object.keys(channel.headers ?? {}).length &&
                !channel.userAgent && !channel.referer && !channel.origin &&
                !/\.m3u8($|[?#])/i.test(channel.streamUrl);
            const direct = args.ffmpeg && plainTs;
            const record = await retryUnreadable(async (attempt) => {
                const dir = attempt === 1 ? channelDir : path.join(channelDir, 'retry');
                fs.mkdirSync(dir, { recursive: true });
                writeLog({ message: `Channel ${index + 1} attempt ${attempt}/2` });
                let captureResult = direct ? undefined : await grab('band');
                if (direct || (plainTs && captureResult.error === 'capture-frame-timeout')) {
                    writeLog({ message: args.keyframes ? 'FFmpeg I-frame capture' : 'FFmpeg timed capture' });
                    captureResult = await require('./capture-ts.cjs').captureTs(channel.streamUrl, profile, args.timeout, args.keyframes);
                }
                if (captureResult.error) {
                    writeLog({ channel: channel.displayName, status: 'failed', message: `${index + 1}/${channels.length} failed: ${captureResult.error}` });
                    return { status: 'failed', error: captureResult.error };
                }
                const frames = captureResult.frames ?? [];
                writeLog({ channel: channel.displayName, message: `${index + 1}/${channels.length} received ${frames.length} crop frame(s)` });
                const variantsByFrame = [];
                for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
                    const frame = frames[frameIndex];
                    if (frame.image && args.full) {
                        const file = path.join(dir, `frame-${frameIndex + 1}-native.png`);
                        fs.writeFileSync(file, frame.image);
                        writeLog({ message: `saved ${file}` });
                    }
                    const enhanced = frame.image ? require('./capture-ts.cjs').enhance(frame) : null;
                    const enhancedLines = enhanced && (args.lines > 1 ? splitFrame(enhanced, args.lines) : [enhanced]);
                    writeLog({ channel: channel.displayName, message: `frame ${frameIndex + 1}/${frames.length}: ${frame.width}x${frame.height}` });
                    const lineFrames = args.lines > 1 ? splitFrame(frame, args.lines) : [frame];
                    const lineResults = [];
                    for (let lineIndex = 0; lineIndex < lineFrames.length; lineIndex += 1) {
                        const lineFrame = lineFrames[lineIndex];
                        const prefix = args.lines > 1 ? `frame-${frameIndex + 1}-line-${lineIndex + 1}` : `crop-${frameIndex + 1}`;
                        const images = Object.fromEntries(Object.entries(variants).map(
                            ([name, transform]) => [name, pngFor(lineFrame, transform)]
                        ));
                        if (enhancedLines) images.lanczos = pngFor(enhancedLines[lineIndex], variants.grayscale);
                        images.adaptive = await adaptivePng(images.grayscale);
                        for (const [variantName, image] of Object.entries(images)) {
                            const variantPath = path.join(dir, `${prefix}-${variantName}.png`);
                            fs.writeFileSync(variantPath, image);
                            writeLog({ channel: channel.displayName, message: `saved ${path.relative(process.cwd(), variantPath)}` });
                        }
                        const recognized = await recognizeAll(worker, images, args.lines > 1 ? '7' : '6');
                        lineResults.push(recognized);
                        for (const [variantName, value] of Object.entries(recognized)) {
                            writeLog({ channel: channel.displayName, message: `${prefix} ${variantName}: ${value.text || '(no text)'} [${Math.round(value.confidence)}%]` });
                        }
                    }
                    const year = await findYear(worker, frame, lineResults, writeLog);
                    if (year) {
                        const yearPath = path.join(dir, `frame-${frameIndex + 1}-year-candidate.png`);
                        fs.writeFileSync(yearPath, pngFor(year.candidate, variants.grayscale));
                        writeLog({ channel: channel.displayName, message: `year search: ${year.text} [${Math.round(year.confidence)}%] saved ${path.relative(process.cwd(), yearPath)}` });
                    } else {
                        writeLog({ channel: channel.displayName, message: 'year search: no verified year, keeping title separately' });
                    }
                    const title = readTitle(lineResults, year?.text);
                    writeLog({ message: 'frame ' + (frameIndex + 1) + ' title: ' + (title ?? '(no agreement)') });
                    variantsByFrame.push({
                        ...(args.lines > 1 ? { lines: lineResults } : lineResults[0]),
                        title,
                        year: year ? { text: year.text, confidence: year.confidence } : null,
                    });
                }
                if (args.full) {
                    writeLog({ channel: channel.displayName, message: 'requesting full-resolution frame' });
                    const full = captureResult.full ? { frames: [captureResult.full] } : await grab('full');
                    if (full.error) {
                        writeLog({ channel: channel.displayName, message: `full-resolution capture failed: ${full.error}` });
                    } else if (full.frames?.[0]) {
                        const fullPath = path.join(dir, 'full.png');
                        fs.writeFileSync(fullPath, frames[0].image ?? pngFor(full.frames[0], variants.grayscale));
                        writeLog({ channel: channel.displayName, message: `saved ${path.relative(process.cwd(), fullPath)} (${full.frames[0].width}x${full.frames[0].height})` });
                    }
                }
                const record = { channelKey: channel.channelKey, displayName: channel.displayName, status: 'captured', frames: variantsByFrame, ...combineFrames(variantsByFrame) };
                const summary = variantsByFrame.flatMap((frame) => {
                    const groups = frame.lines ?? [frame];
                    return groups.flatMap((group, lineIndex) => Object.entries(group).filter(([, value]) => value?.text).map(([name, value]) => `${frame.lines ? `line${lineIndex + 1}-` : ''}${name}="${value.text}" (${Math.round(value.confidence)}%)`));
                }).join('; ') || 'no text';
                writeLog({ message: 'Combined title: ' + (record.combinedTitle ??
                    (record.year ? 'year only (' + record.year + ') — check the crop includes the title' : 'no agreement')) });
                writeLog({ channel: channel.displayName, status: 'captured', message: `${index + 1}/${channels.length} result: ${summary}` });
                return record;
            }, async () => {
                writeLog({ message: 'No agreed title. Capturing fresh frames in 2 seconds.' });
                await new Promise(resolve => setTimeout(resolve, 2000));
            });
            record.channelKey = channel.channelKey;
            record.displayName = channel.displayName;
            const resultPath = path.join(channelDir, 'result.json');
            fs.writeFileSync(resultPath, JSON.stringify(record, null, 2));
            writeLog({ message: 'saved ' + resultPath });
            results.push(record);
        }
    } finally {
        await worker.terminate();
        if (!window.isDestroyed()) window.destroy();
        fs.writeFileSync(path.join(args.output, 'results.json'), JSON.stringify(results, null, 2));
        const captured = results.filter(entry => entry.status === 'captured').length;
        const titles = results.filter(entry => entry.title).length;
        writeLog({ message: `complete: ${captured}/${channels.length} captured, ${titles}/${channels.length} titles recognized` });
        app.quit();
    }
}

app.whenReady().then(() => main()).catch((error) => {
    console.error(`[ocr-harness] ${error instanceof Error ? error.message : String(error)}`);
    app.exit(1);
});
