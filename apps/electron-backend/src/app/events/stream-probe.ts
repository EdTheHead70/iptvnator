/**
 * Stream reachability probe.
 *
 * A cheap "is this URL alive" check that runs in the main process because the
 * renderer cannot do it: a browser request to an arbitrary IPTV host is
 * CORS-blocked, and `no-cors` yields an opaque response where 200, 403 and 404
 * are indistinguishable. Electron does not escape this either — `webSecurity`
 * stays on — so the honest answer has to come from Node.
 *
 * Originally inline in `xtream.events.ts` for catchup URL checks; extracted so
 * VOD multi-source can reuse it, and so that file stays inside its line budget.
 */

import { randomUUID } from 'node:crypto';
import { streamBudget } from '../services/overlay-stream-budget';
import axios, { AxiosRequestConfig } from 'axios';
import { ipcMain } from 'electron';
import {
    XTREAM_CLIENT_USER_AGENT,
    StreamProbeRequestOptions,
    normalizeStreamTestingSettings,
} from '@iptvnator/shared/interfaces';
import { UnsafeUrlError } from './url-safety';
import { requestWithValidatedRedirects } from '../util/validated-axios';

export interface StreamProbePayload extends StreamProbeRequestOptions {
    url: string;
    method?: 'GET' | 'HEAD';
    /**
     * The headers the playlist would actually play this stream with.
     *
     * A panel that requires its configured User-Agent, Referer or Origin
     * answers 401/403 to a request without them — and reporting that as a
     * dead source would be a lie about a stream that plays fine. Probing the
     * way playback requests is the only honest check.
     */
    userAgent?: string | null;
    referer?: string | null;
    origin?: string | null;
}

export interface StreamProbeResponse {
    /**
     * The HTTP status, or 0 when no response was obtained at all.
     *
     * 0 is NOT "offline" — it also covers a timeout and a URL rejected by the
     * redirect-safety policy. Callers must render it as "could not check",
     * never as a dead source.
     */
    status: number;
    url: string;
    /** Round-trip time; present whenever the request completed either way. */
    latencyMs?: number;
    error?: string;
}

export async function runStreamProbe(
    payload: StreamProbePayload,
    signal?: AbortSignal
): Promise<StreamProbeResponse> {
    const method = payload.method === 'GET' ? 'GET' : 'HEAD';
    const settings = normalizeStreamTestingSettings({
        timeoutSeconds:
            typeof payload.timeoutMs === 'number'
                ? payload.timeoutMs / 1000
                : undefined,
        rangeBytes: payload.rangeBytes,
    });
    const config: AxiosRequestConfig = {
        signal,
        method,
        url: payload.url,
        headers: {
            // The playlist's own User-Agent wins when it has one: the default
            // below is a guess that merely gets past most WAFs, while that
            // one is what the server was configured to expect.
            'User-Agent': payload.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
            ...(payload.referer?.trim()
                ? { Referer: payload.referer.trim() }
                : {}),
            ...(payload.origin?.trim()
                ? { Origin: payload.origin.trim() }
                : {}),
            // Some servers reject a bare HEAD but answer a tiny ranged GET.
            ...(method === 'GET'
                ? { Range: `bytes=0-${settings.rangeBytes - 1}` }
                : {}),
        },
        timeout: settings.timeoutSeconds * 1000,
        responseType: method === 'GET' ? 'stream' : undefined,
        validateStatus: () => true,
    };

    // Monotonic: a wall-clock change mid-probe must not yield a negative latency.
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);

    try {
        const response = await requestWithValidatedRedirects(
            payload.url,
            config,
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
            }
        );
        // A ranged GET opens a stream we never read — release it immediately.
        const responseBody = response.data as
            { destroy?: () => void } | undefined;
        responseBody?.destroy?.();
        return {
            status: response.status,
            url: response.config?.url ?? payload.url,
            latencyMs: elapsed(),
        };
    } catch (error) {
        // A refusal still answers the question "is anything there".
        if (axios.isAxiosError(error) && error.response) {
            return {
                status: error.response.status,
                url: payload.url,
                latencyMs: elapsed(),
            };
        }

        if (error instanceof UnsafeUrlError) {
            return {
                status: 0,
                url: payload.url,
                error: 'blocked',
            };
        }

        const code = (error as NodeJS.ErrnoException | null)?.code;
        const reason =
            code === 'ETIMEDOUT' || code === 'ECONNABORTED'
                ? 'timeout'
                : code === 'ENOTFOUND' || code === 'EAI_AGAIN'
                  ? 'dns'
                  : code === 'ECONNREFUSED'
                    ? 'refused'
                    : code === 'ECONNRESET'
                      ? 'reset'
                      : code === 'ERR_INVALID_URL'
                        ? 'blocked'
                        : 'network';
        return { status: 0, url: payload.url, error: reason };
    }
}

export function registerStreamProbeHandlers(): void {
    const batches = new Map<string, () => void>();
    ipcMain.handle('STREAM_TEST_BEGIN', async ({ sender }) => {
        const id = randomUUID();
        const release = () => {
            sender.removeListener('destroyed', release);
            sender.removeListener('did-start-navigation', navigate);
            batches.delete(id);
            streamBudget.endTest(id);
        };
        function navigate(
            details: Electron.WebContentsDidStartNavigationEventParams
        ) {
            if (details.isMainFrame && !details.isSameDocument) release();
        }
        batches.set(id, release);
        sender.once('destroyed', release);
        sender.on('did-start-navigation', navigate);
        await streamBudget.beginTest(id);
        return id;
    });
    ipcMain.handle(
        'STREAM_TEST_PREPARE',
        ({ sender }, id: string, maximum: number) =>
            streamBudget.prepareTest(id, maximum, (sessionId) =>
                sender.send('STREAM_TEST_STOP_PLAYBACK', sessionId)
            )
    );
    ipcMain.handle('STREAM_TEST_END', (_event, id: string) =>
        batches.get(id)?.()
    );
    ipcMain.handle(
        'STREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => {
            if (payload.maxStreams === undefined)
                return runStreamProbe(payload);
            const result = await streamBudget.probe(
                payload.maxStreams,
                (signal) => runStreamProbe(payload, signal)
            );
            return (
                result ?? { status: 0, url: payload.url, error: 'stream-limit' }
            );
        }
    );

    // Retained for the Xtream catchup variant probe, which predates this
    // module and whose renderer call site still uses the old channel.
    ipcMain.handle(
        'XTREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => runStreamProbe(payload)
    );
}
