// Hidden capture page for on-screen title scanning.
//
// The main process sends a capture request per channel; this page attaches
// the matching decoder to a muted video element, waits for the first decodable frame, and
// returns the profile's crop band as raw RGBA (upscaled). Kept deliberately
// tiny: no player UI, no settings — the main process owns the scan policy
// and does the OCR.

import { createCaptureEngine, type CaptureEngine } from './overlay-capture-engine';
import { loadCaptureStream } from './overlay-capture-stream';

interface OverlayTitleProfile {
    readonly id: string;
    readonly crop: {
        readonly xFrac: number;
        readonly yFrac: number;
        readonly wFrac: number;
        readonly hFrac: number;
    };
    readonly scale: number;
    readonly stability?: {
        readonly grabs?: number;
        readonly grabDelayMs?: number;
    };
}

interface CaptureRequest {
    readonly requestId: string;
    readonly streamUrl: string;
    readonly profile: OverlayTitleProfile;
    /** 'full' returns the whole (downscaled) frame for the crop configurator. */
    readonly mode?: 'band' | 'full';
}

interface CaptureReply {
    readonly requestId?: string;
    readonly frames: readonly {
        readonly data: Uint8ClampedArray;
        readonly width: number;
        readonly height: number;
    }[];
    readonly error?: string;
}

declare global {
    interface Window {
        overlayCapture: {
            onRequest: (
                handler: (request: CaptureRequest) => void,
            ) => void;
            sendFrames: (reply: CaptureReply) => void;
        };
    }
}

const video = document.createElement('video');
video.muted = true;
video.autoplay = true;
video.crossOrigin = 'anonymous';
video.playsInline = true;
document.body.append(video);

const METADATA_TIMEOUT_MS = 15_000;
const FIRST_FRAME_DELAY_MS = 500; // let the decoder attach after play
const DISCARDED_FRAMES = 4; // MPEG-TS streams can expose partial pre-keyframes

/** The loaded engine; destroyed before (and after) the next load. */
let engine: CaptureEngine | undefined;

function destroyEngine(): void {
    engine?.destroy();
    engine = undefined;
}

/** Attaches the stream and resolves once it is playing. */
function loadStream(streamUrl: string): Promise<void> {
    destroyEngine();
    engine = createCaptureEngine(streamUrl);
    return loadCaptureStream(video, engine, streamUrl);
}

/** Grabs one full frame, then cuts and scales the profile's crop band. */
async function grabBand(profile: OverlayTitleProfile): Promise<{
    data: Uint8ClampedArray;
    width: number;
    height: number;
}> {
    if (!video.videoWidth) {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error('video metadata timeout')),
                METADATA_TIMEOUT_MS,
            );
            video.addEventListener(
                'loadeddata',
                () => {
                    clearTimeout(timer);
                    resolve();
                },
                { once: true },
            );
        });
    }
    const full = document.createElement('canvas');
    full.width = video.videoWidth;
    full.height = video.videoHeight;
    const fullCtx = full.getContext('2d', { willReadFrequently: true });
    if (!fullCtx) throw new Error('canvas unavailable');
    fullCtx.drawImage(video, 0, 0);

    const width = Math.max(
        3,
        Math.round(profile.crop.wFrac * full.width * profile.scale),
    );
    const height = Math.max(
        3,
        Math.round(profile.crop.hFrac * full.height * profile.scale),
    );
    const band = document.createElement('canvas');
    band.width = width;
    band.height = height;
    const bandCtx = band.getContext('2d', { willReadFrequently: true });
    if (!bandCtx) throw new Error('canvas unavailable');
    // Preserve small overlay glyphs when the configured band is upscaled for OCR.
    bandCtx.imageSmoothingEnabled = false;
    bandCtx.drawImage(
        full,
        Math.round(profile.crop.xFrac * full.width),
        Math.round(profile.crop.yFrac * full.height),
        Math.round(profile.crop.wFrac * full.width),
        Math.round(profile.crop.hFrac * full.height),
        0,
        0,
        width,
        height,
    );
    const frame = bandCtx.getImageData(0, 0, width, height);
    return { data: frame.data, width: frame.width, height: frame.height };
}

let current: AbortController | undefined;
let activeCancel: (() => void) | undefined;

const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Do not OCR the first frame reported by the media element.  Live MPEG-TS
 * streams commonly need a few decoded frames before SPS/PPS and the first
 * complete keyframe are available.  requestVideoFrameCallback is preferable
 * to a timer because it only advances after a frame was actually decoded.
 */
async function discardInitialFrames(signal: AbortSignal): Promise<void> {
    const callbackVideo = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (
            callback: (now: number, metadata: unknown) => void,
        ) => number;
    };
    for (let index = 0; index < DISCARDED_FRAMES; index++) {
        if (signal.aborted) return;
        if (callbackVideo.requestVideoFrameCallback) {
            await new Promise<void>((resolve) => {
                let settled = false;
                const finish = () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve();
                };
                const timer = setTimeout(finish, 1_000);
                callbackVideo.requestVideoFrameCallback?.(() => finish());
            });
        } else {
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => resolve()),
            );
        }
    }
}

window.overlayCapture.onRequest(async (request) => {
    activeCancel?.();
    let settled = false;
    const reply = (value: CaptureReply) => {
        if (settled) return;
        settled = true;
        window.overlayCapture.sendFrames({ ...value, requestId: request.requestId });
    };
    const cancel = () => reply({ frames: [], error: 'capture-cancelled' });
    activeCancel = cancel;
    current?.abort();
    const controller = new AbortController();
    current = controller;
    try {
        await loadStream(request.streamUrl);
        await sleep(FIRST_FRAME_DELAY_MS);
        await discardInitialFrames(controller.signal);
        if (controller.signal.aborted) return;
        if (request.mode === 'full') {
            const frame = await grabFullFrameWithRetry(controller.signal);
            if (controller.signal.aborted) return;
            reply({ frames: [frame] });
            return;
        }
        // The stability vote needs several grabs of the same band, spread
        // over a moment: a single frame can catch a scene transition.
        const grabs = Math.max(1, request.profile.stability?.grabs ?? 1);
        const delay = request.profile.stability?.grabDelayMs ?? 0;
        const frames = [];
        for (let index = 0; index < grabs; index++) {
            if (index > 0) await sleep(delay);
            if (controller.signal.aborted) return;
            frames.push(await grabBand(request.profile));
        }
        if (controller.signal.aborted) return;
        reply({ frames });
    } catch (error) {
        if (!controller.signal.aborted) {
            reply({
                frames: [],
                error:
                    error instanceof Error ? error.message : String(error),
            });
        }
    } finally {
        if (activeCancel === cancel) activeCancel = undefined;
        current = undefined;
        // The engine outlives a single capture otherwise: each channel
        // would leak its loader, listeners and segment timers.
        destroyEngine();
    }
});

/** A full preview is user-triggered; tolerate a transient decoder handoff. */
async function grabFullFrameWithRetry(signal: AbortSignal): Promise<{
    data: Uint8ClampedArray;
    width: number;
    height: number;
}> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (signal.aborted) throw new Error('capture-cancelled');
        try {
            const frame = await grabFullFrame();
            if (frame.width >= 3 && frame.height >= 3) return frame;
            lastError = new Error('capture-frame-too-small');
        } catch (error) {
            lastError = error;
        }
        await sleep(250);
    }
    throw lastError instanceof Error ? lastError : new Error('capture-frame-failed');
}

/** The whole native-resolution frame for the crop configurator's preview. */
async function grabFullFrame(): Promise<{
    data: Uint8ClampedArray;
    width: number;
    height: number;
}> {
    if (!video.videoWidth) {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error('video metadata timeout')),
                METADATA_TIMEOUT_MS,
            );
            video.addEventListener(
                'loadeddata',
                () => {
                    clearTimeout(timer);
                    resolve();
                },
                { once: true },
            );
        });
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(video, 0, 0);
    const frame = ctx.getImageData(0, 0, width, height);
    return { data: frame.data, width: frame.width, height: frame.height };
}
