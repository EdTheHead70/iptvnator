/// <reference lib="dom" />
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';

type Listener = (
    event: unknown,
    data: { fatal?: boolean; details?: string }
) => void;
export interface CaptureEngine {
    on(event: string, listener: Listener): void;
    off(event: string, listener: Listener): void;
    loadSource(url: string): void;
    attachMedia(video: HTMLVideoElement): void;
    destroy(): void;
}

/** Use the same URL routing as the built-in player, including raw portal streams. */
export function createCaptureEngine(url: string): CaptureEngine {
    const kind = resolvePlaybackUrlSourceKind(url);
    if (kind === PlaybackSourceKind.Hls) {
        return new Hls({ enableWorker: false, backBufferLength: 0 });
    }
    const listeners = new Map<string, Set<Listener>>();
    let source = url;
    let player: ReturnType<typeof mpegts.createPlayer> | undefined;
    let media: HTMLVideoElement | undefined;
    const emit = (event: string, data = {}) => {
        for (const listener of listeners.get(event) ?? [])
            listener(event, data);
    };
    return {
        on(event, listener) {
            const group = listeners.get(event) ?? new Set<Listener>();
            group.add(listener);
            listeners.set(event, group);
        },
        off(event, listener) {
            listeners.get(event)?.delete(listener);
        },
        loadSource(value) {
            source = value;
        },
        attachMedia(video) {
            media = video;
            if (kind === PlaybackSourceKind.MpegTs) {
                mpegts.LoggingControl.enableAll = false;
                player = mpegts.createPlayer(
                    { type: 'mpegts', isLive: true, url: source },
                    { enableWorker: false, lazyLoad: false }
                );
                // Do not forward provider error strings: they may include credentials.
                player.on(mpegts.Events.ERROR, () =>
                    emit(Hls.Events.ERROR, {
                        fatal: true,
                        details: 'transport stream load or decode failed',
                    })
                );
                player.attachMediaElement(video);
                player.load();
            } else {
                video.src = source;
                video.load();
            }
            emit(Hls.Events.MANIFEST_PARSED);
        },
        destroy() {
            player?.destroy();
            media?.pause();
            media?.removeAttribute('src');
            media?.load();
            listeners.clear();
        },
    };
}
