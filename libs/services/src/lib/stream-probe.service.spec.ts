import { Injector, runInInjectionContext } from '@angular/core';
import type { StreamProbeHeaders } from '@iptvnator/shared/interfaces';
import { StreamProbeService } from './stream-probe.service';

type ProbeFn = jest.Mock<
    Promise<{ status: number; url: string; latencyMs?: number }>,
    [string, ('GET' | 'HEAD')?, StreamProbeHeaders?]
>;

/**
 * jsdom owns `window`, so the bridge is attached to it rather than replacing
 * it — assigning over `globalThis.window` silently does nothing here.
 */
function withBridge(probeStreamUrl: ProbeFn | undefined) {
    const host = window as unknown as { electron?: unknown };
    if (probeStreamUrl) {
        host.electron = { probeStreamUrl };
    } else {
        delete host.electron;
    }
    const injector = Injector.create({ providers: [] });
    return runInInjectionContext(injector, () => new StreamProbeService());
}

function ok(status: number, latencyMs = 42): ProbeFn {
    return jest.fn().mockResolvedValue({ status, url: 'u', latencyMs });
}

describe('StreamProbeService', () => {
    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('drops a cached failure on a fresh retest', async () => {
        const bridge = ok(200);
        bridge.mockResolvedValueOnce({ status: 403, url: 'u' });
        const service = withBridge(bridge);
        const url = 'https://example.test/channel';
        const options = { cacheSeconds: 30 };
        await service.probe(url, 'HEAD', undefined, options);
        expect(service.peek(url, 'HEAD', undefined, options)?.status).toBe(
            'fail'
        );
        await service.probe(url, 'HEAD', undefined, { cacheSeconds: 0 });
        expect(service.peek(url, 'HEAD', undefined, options)).toBeNull();
    });

    it('forwards custom timeout/range settings and can disable HEAD fallback and caching', async () => {
        const bridge = ok(405);
        const service = withBridge(bridge);
        const options = {
            timeoutSeconds: 4,
            rangeBytes: 16384,
            headFallback: false,
            cacheSeconds: 0,
        };
        await service.probe('http://x/settings', 'HEAD', undefined, options);
        expect(bridge).toHaveBeenCalledWith(
            'http://x/settings',
            'HEAD',
            undefined,
            { timeoutMs: 4000, rangeBytes: 16384 }
        );
        expect(bridge).toHaveBeenCalledTimes(1);
        await service.probe('http://x/settings', 'HEAD', undefined, options);
        expect(bridge).toHaveBeenCalledTimes(2);
    });

    it('does not reuse cached results from a different probe size', async () => {
        const bridge = ok(200);
        const service = withBridge(bridge);
        await service.probe('http://x/settings', 'GET', undefined, {
            rangeBytes: 4096,
        });
        await service.probe('http://x/settings', 'GET', undefined, {
            rangeBytes: 16384,
        });
        expect(bridge).toHaveBeenCalledTimes(2);
    });

    it('expires cached answers using the configured duration', async () => {
        let now = 1000;
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        try {
            const bridge = ok(200);
            const service = withBridge(bridge);
            const options = { cacheSeconds: 2 };
            await service.probe('http://x/cache', 'HEAD', undefined, options);
            now += 1000;
            await service.probe('http://x/cache', 'HEAD', undefined, options);
            expect(bridge).toHaveBeenCalledTimes(1);
            now += 1001;
            await service.probe('http://x/cache', 'HEAD', undefined, options);
            expect(bridge).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
        }
    });

    it('reports unknown, not fail, without a bridge', async () => {
        const service = withBridge(undefined);

        expect(service.isAvailable).toBe(false);
        await expect(service.probe('http://x/y.mkv')).resolves.toEqual({
            status: 'unknown',
            reason: 'unavailable',
        });
    });

    it('maps a success status to ok with its latency', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        const result = await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledWith('http://x/y.mkv', 'HEAD', undefined);
        expect(result).toEqual(
            expect.objectContaining({ status: 'ok', latencyMs: 42 })
        );
    });

    it('does not answer one playlist with another’s probe result', async () => {
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 200, url: 'http://x/y.mkv' })
            // 404, not 403: this test is about cache keying, and a 403 would
            // now earn a ranged-GET retry and muddy the call count.
            .mockResolvedValueOnce({ status: 404, url: 'http://x/y.mkv' });
        const service = withBridge(probe as ProbeFn);

        const first = await service.probe('http://x/y.mkv', 'HEAD', {
            userAgent: 'PlayerOne/1.0',
        });
        const second = await service.probe('http://x/y.mkv', 'HEAD', {
            userAgent: 'PlayerTwo/2.0',
        });

        // Two playlists can share a stream URL and require different headers.
        // Reusing the first answer would state the second source is dead
        // without ever having asked it.
        expect(probe).toHaveBeenCalledTimes(2);
        expect(first.status).toBe('ok');
        expect(second.status).toBe('fail');
    });

    it('carries the playlist headers into both attempts', async () => {
        const headers = { userAgent: 'MyPlayer/2.0', referer: 'http://x/' };
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 405, url: 'http://x/y.mkv' })
            .mockResolvedValueOnce({ status: 200, url: 'http://x/y.mkv' });
        const service = withBridge(probe as ProbeFn);

        await service.probe('http://x/y.mkv', 'HEAD', headers);

        // The GET retry has to carry them too, or the fallback answers 403
        // for a stream the first attempt was merely not allowed to HEAD.
        expect(probe).toHaveBeenNthCalledWith(
            1,
            'http://x/y.mkv',
            'HEAD',
            headers
        );
        expect(probe).toHaveBeenNthCalledWith(
            2,
            'http://x/y.mkv',
            'GET',
            headers
        );
    });

    it('maps a refusal to fail once the GET retry agrees', async () => {
        // 403 earns a retry, but a 403 to the ranged GET too is a real answer.
        const service = withBridge(ok(403));

        await expect(service.probe('http://x/y.mkv')).resolves.toEqual(
            expect.objectContaining({ status: 'fail', httpStatus: 403 })
        );
    });

    it('keeps a proxy challenge inconclusive and uncached', async () => {
        const probe = ok(407);
        const service = withBridge(probe);
        const url = 'https://example.test/live';
        await expect(service.probe(url)).resolves.toMatchObject({
            status: 'unknown',
            httpStatus: 407,
        });
        await service.probe(url);
        expect(probe).toHaveBeenCalledTimes(2);
    });

    it('maps status 0 to unknown — never to unavailable', async () => {
        // 0 covers a timeout and a policy rejection as well as a dead host, so
        // it means "could not check", not "the source is dead".
        const service = withBridge(ok(0));

        await expect(service.probe('http://x/y.mkv')).resolves.toEqual(
            expect.objectContaining({ status: 'unknown', httpStatus: 0 })
        );
    });

    it.each([400, 403, 405, 501, 500, 502, 503, 504])(
        'retries with a ranged GET when the server refuses HEAD with %i',
        async (status) => {
            // Plenty of stream servers reject HEAD yet serve the media over
            // GET; reporting those as unavailable would be a confident lie.
            // 400 and 403 are what a WAF returns for an unexpected HEAD, and
            // treating those as dead ranks a working source below worse ones.
            // 500-504 are what a gateway answers when HEAD never reached the
            // streaming upstream; the ranged GET is what playback does.
            const probe = jest
                .fn()
                .mockResolvedValueOnce({ status, url: 'u' })
                .mockResolvedValueOnce({ status: 206, url: 'u', latencyMs: 30 })
                .mockName('probeStreamUrl') as ProbeFn;
            const service = withBridge(probe);

            const result = await service.probe('http://x/y.mkv');

            expect(probe).toHaveBeenNthCalledWith(
                1,
                'http://x/y.mkv',
                'HEAD',
                undefined
            );
            expect(probe).toHaveBeenNthCalledWith(
                2,
                'http://x/y.mkv',
                'GET',
                undefined
            );
            expect(result.status).toBe('ok');
        }
    );

    it('reports a real failure when the GET retry fails the same way', async () => {
        // The fallback is honesty, not generosity: a gateway that 502s the
        // ranged GET too really is unreachable right now.
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 502, url: 'u' })
            .mockResolvedValueOnce({ status: 502, url: 'u' });
        const service = withBridge(probe as ProbeFn);

        await expect(service.probe('http://x/y.mkv')).resolves.toEqual(
            expect.objectContaining({ status: 'fail', httpStatus: 502 })
        );
        expect(probe).toHaveBeenCalledTimes(2);
    });

    it('does not retry a status that names the resource, not the method', async () => {
        // 404 is about this URL; retrying it with another verb proves nothing.
        const probe = ok(404);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('serves a repeat probe from cache', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');
        await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('collapses concurrent probes of the same url into one request', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        await Promise.all([
            service.probe('http://x/y.mkv'),
            service.probe('http://x/y.mkv'),
        ]);

        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('does not cache an unknown outcome', async () => {
        // Caching "could not measure" would keep a good source looking
        // unverified for the whole TTL.
        const probe = ok(0);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');
        expect(service.peek('http://x/y.mkv')).toBeNull();
    });
});
