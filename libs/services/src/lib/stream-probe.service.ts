import { Injectable } from '@angular/core';
import {
    normalizeStreamTestingSettings,
    StreamTestingSettings,
} from '@iptvnator/shared/interfaces';
import type {
    StreamProbeHeaders,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';

/**
 * On-demand stream reachability checks via the Electron main process.
 *
 * The renderer cannot do this itself: a browser request to an arbitrary IPTV
 * host is CORS-blocked, and `no-cors` returns an opaque response in which 200,
 * 403 and 404 are indistinguishable. So in the PWA `isAvailable` is false and
 * every source stays honestly "unchecked" rather than being guessed at.
 *
 * Probing is explicitly user-triggered — this is not a background pinger.
 */

/** A cached answer and its completion time; each test chooses its cache lifetime. */

interface CacheEntry {
    result: VodSourceProbeResult;
    storedAt: number;
}

@Injectable({ providedIn: 'root' })
export class StreamProbeService {
    private readonly cache = new Map<string, CacheEntry>();
    /** Deduplicates concurrent probes of the same URL into one request. */
    private readonly inFlight = new Map<
        string,
        Promise<VodSourceProbeResult>
    >();

    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.probeStreamUrl === 'function'
        );
    }

    /**
     * The key an answer is stored under.
     *
     * Not the URL alone: the same stream URL can be shared by two playlists
     * that require different headers, and one of them answering 403 says
     * nothing about the other. Reusing that result would state a source is
     * dead without ever having asked it.
     */
    private cacheKey(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: Partial<StreamTestingSettings>
    ): string {
        const settings = normalizeStreamTestingSettings(options);
        return [
            url,
            method,
            headers?.userAgent ?? '',
            headers?.referer ?? '',
            headers?.origin ?? '',
            ...(options
                ? [
                      settings.timeoutSeconds,
                      settings.rangeBytes,
                      settings.headFallback,
                  ]
                : []),
        ].join('\u0000');
    }

    /** A cached result for this exact request, if one is still fresh. */
    peek(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: Partial<StreamTestingSettings>
    ): VodSourceProbeResult | null {
        const ttl = normalizeStreamTestingSettings(options).cacheSeconds * 1000;
        const entry = this.cache.get(
            this.cacheKey(url, method, headers, options)
        );
        if (!ttl || !entry || Date.now() - entry.storedAt > ttl) {
            return null;
        }
        return entry.result;
    }

    /**
     * @param headers what the owning playlist plays this stream with. A panel
     * that requires them answers 401/403 without them, and a source that plays
     * fine must never be reported as dead.
     */
    async probe(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: Partial<StreamTestingSettings>,
        maxStreams?: number
    ): Promise<VodSourceProbeResult> {
        if (!this.isAvailable || !url) {
            // Not "offline" — we are simply unable to find out.
            return {
                status: 'unknown',
                reason: url ? 'unavailable' : 'missing',
            };
        }

        const key = this.cacheKey(url, method, headers, options);
        // A forced retest supersedes any previous verdict for this request.
        if (options?.cacheSeconds === 0) this.cache.delete(key);
        const cached = this.peek(url, method, headers, options);
        if (cached) {
            return cached;
        }

        const pending = this.inFlight.get(key);
        if (pending) {
            return pending;
        }

        const request = this.runProbe(
            url,
            method,
            headers,
            options,
            maxStreams
        ).finally(() => {
            this.inFlight.delete(key);
        });
        this.inFlight.set(key, request);
        return request;
    }

    /** Drops cached results, e.g. after a playlist refresh changed the URLs. */
    invalidate(): void {
        this.cache.clear();
    }

    private async runProbe(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: Partial<StreamTestingSettings>,
        maxStreams?: number
    ): Promise<VodSourceProbeResult> {
        const settings = normalizeStreamTestingSettings(options);
        const request = (requestMethod: 'HEAD' | 'GET') =>
            options
                ? window.electron.probeStreamUrl(url, requestMethod, headers, {
                      ...(maxStreams !== undefined ? { maxStreams } : {}),
                      timeoutMs: settings.timeoutSeconds * 1000,
                      rangeBytes: settings.rangeBytes,
                  })
                : window.electron.probeStreamUrl(url, requestMethod, headers);
        let result: VodSourceProbeResult;

        try {
            let response = await request(method);

            // Plenty of stream servers reject HEAD outright yet serve the media
            // happily over GET. Reporting those as unavailable would be a
            // confident lie, so retry once with the ranged GET the main process
            // already supports.
            if (
                settings.headFallback &&
                method === 'HEAD' &&
                refusesHeadRequests(response.status)
            ) {
                response = await request('GET');
            }

            result = {
                ...(response.status === 0
                    ? unknownDetails(response.error)
                    : {}),
                status: toProbeStatus(response.status),
                httpStatus: response.status,
                latencyMs: response.latencyMs,
                probedAt: new Date().toISOString(),
            };
        } catch (error) {
            // The probed URL is a stream URL, and Xtream builds those out
            // of the username and password — never log one raw.
            console.warn('Stream probe failed:', redactSensitiveData(error));
            result = { status: 'unknown', reason: 'internal' };
        }

        // Only cache answers. An 'unknown' is a failure to measure, and
        // caching it would keep a perfectly good source looking unverified
        // for the whole TTL.
        if (settings.cacheSeconds > 0 && result.status !== 'unknown') {
            this.cache.set(this.cacheKey(url, method, headers, options), {
                result,
                storedAt: Date.now(),
            });
        }

        return result;
    }
}

/**
 * Map an HTTP status onto a verdict.
 *
 * Status 0 means no response was obtained at all — a timeout, or a URL the
 * redirect-safety policy refused. That is NOT evidence the source is dead, so
 * it maps to 'unknown' and the UI keeps offering a check.
 */
/**
 * Statuses that may mean "not this method" rather than "not this resource".
 *
 * 405/501 say so outright. 403 and 400 are the ones a WAF or a stream server
 * returns for a HEAD it does not expect while serving the same URL over GET
 * perfectly well. 500-504 are what a gateway fronting a streaming upstream
 * answers when HEAD never reached it or the upstream cannot serve the verb —
 * panels that proxy their media answer every HEAD with 502 while the ranged
 * GET (what playback does) works. Calling any of these unavailable is a
 * confident lie that also ranks the source below worse ones. The retry is
 * bounded (one ranged GET), so being generous here costs a request, while
 * being strict costs a working source.
 */
function refusesHeadRequests(httpStatus: number): boolean {
    return (
        httpStatus === 400 ||
        httpStatus === 403 ||
        httpStatus === 405 ||
        httpStatus === 501 ||
        (httpStatus >= 500 && httpStatus <= 504)
    );
}

function toProbeStatus(httpStatus: number): VodSourceProbeResult['status'] {
    // A proxy challenge tells us nothing about the upstream stream.
    if (httpStatus === 0 || httpStatus === 407) {
        return 'unknown';
    }
    if (httpStatus >= 200 && httpStatus < 400) {
        return 'ok';
    }
    return 'fail';
}

function unknownDetails(
    error?: string
): Pick<VodSourceProbeResult, 'reason' | 'streamLimited'> {
    switch (error) {
        case 'stream-limit':
            return { streamLimited: true, reason: 'limited' };
        case 'timeout':
        case 'dns':
        case 'refused':
        case 'reset':
        case 'blocked':
            return { reason: error };
        default:
            return { reason: 'network' };
    }
}
