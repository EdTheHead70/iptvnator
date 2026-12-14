import Hls from 'hls.js';
import { loadCaptureStream } from './overlay-capture-stream';
jest.mock('hls.js', () => ({
    __esModule: true,
    default: { Events: { ERROR: 'error', MANIFEST_PARSED: 'manifest' } },
}));

describe('capture stream frame readiness', () => {
    function setup() {
        const events = new Map<string, () => void>();
        const engineEvents = new Map<string, (...args: unknown[]) => void>();
        const video = {
            readyState: 2,
            videoWidth: 1920,
            pause: jest.fn(),
            removeAttribute: jest.fn(),
            load: jest.fn(() => {
                video.readyState = 0;
                video.videoWidth = 0;
            }),
            play: jest.fn().mockResolvedValue(undefined),
            addEventListener: jest.fn((name, callback) =>
                events.set(name, callback)
            ),
            removeEventListener: jest.fn((name) => events.delete(name)),
        };
        const engine = {
            on: jest.fn((name, callback) => engineEvents.set(name, callback)),
            off: jest.fn((name) => engineEvents.delete(name)),
            loadSource: jest.fn(),
            attachMedia: jest.fn(),
        };
        return { video, engine, events, engineEvents };
    }
    it('does not capture the previous picture or resolve at manifest time', async () => {
        const { video, engine, events, engineEvents } = setup();
        let completed = false;
        const loaded = loadCaptureStream(
            video as never,
            engine as unknown as Hls,
            'https://stream.example/selected.m3u8'
        ).then(() => {
            completed = true;
        });
        expect(video.pause).toHaveBeenCalled();
        expect(video.removeAttribute).toHaveBeenCalledWith('src');
        expect(video.load).toHaveBeenCalled();
        expect(engine.loadSource).toHaveBeenCalledWith(
            'https://stream.example/selected.m3u8'
        );
        engineEvents.get('manifest')?.();
        events.get('loadeddata')?.(); // An obsolete event with no current data cannot win.
        await Promise.resolve();
        expect(completed).toBe(false);
        video.readyState = 2;
        video.videoWidth = 1280;
        events.get('loadeddata')?.();
        await loaded;
        expect(completed).toBe(true);
        expect(events.size).toBe(0);
    });
    it('reports a safe failure code without forwarding provider error text', async () => {
        const { video, engine, engineEvents } = setup();
        const loaded = loadCaptureStream(
            video as never,
            engine as unknown as Hls,
            'https://stream.example/selected.m3u8'
        );
        const assertion = expect(loaded).rejects.toThrow(
            'capture-access-denied'
        );
        engineEvents.get('error')?.('error', {
            fatal: true,
            response: { code: 403 },
            details: 'https://stream.example/private',
        });
        await assertion;
    });
    it('times out rather than using an old frame when the selected stream produces none', async () => {
        jest.useFakeTimers();
        try {
            const { video, engine } = setup();
            const loaded = loadCaptureStream(
                video as never,
                engine as unknown as Hls,
                'https://stream.example/unavailable'
            );
            const assertion = expect(loaded).rejects.toThrow(
                'capture-frame-timeout'
            );
            jest.advanceTimersByTime(15_000);
            await assertion;
        } finally {
            jest.useRealTimers();
        }
    });
});
