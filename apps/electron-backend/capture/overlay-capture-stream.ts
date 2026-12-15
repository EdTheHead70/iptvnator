/// <reference lib="dom" />
import Hls from 'hls.js';
import type { CaptureEngine } from './overlay-capture-engine';

/** A manifest is not a frame. Clear the old picture and wait for new decoded data. */
export function loadCaptureStream(
    video: HTMLVideoElement,
    engine: CaptureEngine,
    streamUrl: string
): Promise<void> {
    video.pause();
    video.removeAttribute('src');
    video.load();
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            video.removeEventListener('loadeddata', onLoaded);
            video.removeEventListener('error', onVideoError);
            engine.off(Hls.Events.ERROR, onError);
            engine.off(Hls.Events.MANIFEST_PARSED, onManifest);
            if (error) reject(error);
            else resolve();
        };
        const onLoaded = () => {
            if (video.readyState >= 2 && video.videoWidth > 0) finish();
        };
        const onVideoError = () => finish(new Error('capture-decode-failed'));
        const onError = (
            _event: unknown,
            data: {
                fatal?: boolean;
                details?: string;
                type?: string;
                response?: { code?: number };
            }
        ) => {
            if (!data.fatal) return;
            const status = data.response?.code;
            const code =
                status === 401 || status === 403
                    ? 'capture-access-denied'
                    : data.type === 'mediaError'
                      ? 'capture-decode-failed'
                      : data.details === 'manifestParsingError'
                        ? 'capture-format-unsupported'
                        : 'capture-stream-load-failed';
            finish(new Error(code));
        };
        const onManifest = () => {
            void video
                .play()
                .catch(() => {
                    video.muted = true;
                    window.setTimeout(() => {
                        void video.play().catch(() => finish(new Error('capture-play-failed')));
                    }, 100);
                });
        };
        const timer = setTimeout(
            () => finish(new Error('capture-frame-timeout')),
            15_000
        );
        video.addEventListener('loadeddata', onLoaded);
        video.addEventListener('error', onVideoError);
        engine.on(Hls.Events.ERROR, onError);
        engine.on(Hls.Events.MANIFEST_PARSED, onManifest);
        engine.loadSource(streamUrl);
        engine.attachMedia(video);
    });
}
