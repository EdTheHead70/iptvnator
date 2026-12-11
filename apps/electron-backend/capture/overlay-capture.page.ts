// Hidden capture page for on-screen title scanning.
//
// The main process sends a capture request per channel; this page attaches
// hls.js to a muted video element, waits for the first decodable frame, and
// returns the profile's crop band as raw RGBA (upscaled). Kept deliberately
// tiny: no player UI, no settings — the main process owns the scan policy
// and does the OCR.

import Hls from 'hls.js';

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
    readonly streamUrl: string;
    readonly profile: OverlayTitleProfile;
    /** 'full' returns the whole (downscaled) frame for the crop configurator. */
    readonly mode?: 'band' | 'full';
}

interface CaptureReply {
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
video.playsInline = true;
document.body.append(video);

const METADATA_TIMEOUT_MS = 15_000;
const FIRST_FRAME_DELAY_MS = 500; // let the first frames settle after play

/** The loaded engine; destroyed before (and after) the next load. */
let engine: Hls | undefined;

function destroyEngine(): void {
    engine?.destroy();
    engine = undefined;
}

/** Attaches the stream and resolves once it is playing. */
function loadStream(streamUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
        destroyEngine();
        const next = new Hls({
            enableWorker: false,
            backBufferLength: 0,
        });
        engine = next;
        const fail = (details: string) => {
            destroyEngine();
            reject(new Error(`hls: ${details}`));
        };
        next.on(Hls.Events.ERROR, (_e, data) => {
            if (data.fatal) fail(data.details ?? 'fatal load error');
        });
        next.on(Hls.Events.MANIFEST_PARSED, () => {
            video.play().catch(() => {
                /* muted autoplay is permitted; keep going regardless */
            });
            resolve();
        });
        next.loadSource(streamUrl);
        next.attachMedia(video);
    });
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
        1,
        Math.round(profile.crop.wFrac * full.width * profile.scale),
    );
    const height = Math.max(
        1,
        Math.round(profile.crop.hFrac * full.height * profile.scale),
    );
    const band = document.createElement('canvas');
    band.width = width;
    band.height = height;
    const bandCtx = band.getContext('2d', { willReadFrequently: true });
    if (!bandCtx) throw new Error('canvas unavailable');
    bandCtx.imageSmoothingEnabled = true;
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
    return bandCtx.getImageData(0, 0, width, height);
}

let current: AbortController | undefined;

const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

window.overlayCapture.onRequest(async (request) => {
    current?.abort();
    const controller = new AbortController();
    current = controller;
    try {
        await loadStream(request.streamUrl);
        await sleep(FIRST_FRAME_DELAY_MS);
        if (controller.signal.aborted) return;
        if (request.mode === 'full') {
            const frame = await grabFullFrame();
            if (controller.signal.aborted) return;
            window.overlayCapture.sendFrames({ frames: [frame] });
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
        window.overlayCapture.sendFrames({ frames });
    } catch (error) {
        if (!controller.signal.aborted) {
            window.overlayCapture.sendFrames({
                frames: [],
                error:
                    error instanceof Error ? error.message : String(error),
            });
        }
    } finally {
        current = undefined;
        // The engine outlives a single capture otherwise: each channel
        // would leak its loader, listeners and segment timers.
        destroyEngine();
    }
});

/** The whole frame, downscaled, for the crop configurator's preview. */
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
    const maxPreviewWidth = 640;
    const scale = Math.min(
        1,
        maxPreviewWidth / (video.videoWidth || maxPreviewWidth),
    );
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(video, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
}
