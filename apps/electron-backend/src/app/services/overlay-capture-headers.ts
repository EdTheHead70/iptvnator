import type { WebContents } from 'electron';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';

/** A dedicated capture session is the only caller; never touch defaultSession. */
export function installCaptureHeaders(
    contents: WebContents,
    channel: OverlayTitleScanChannel
): () => void {
    const origin = new URL(channel.streamUrl).origin;
    const headers: Record<string, string> = {};
    const allowed = new Set([
        'user-agent',
        'referer',
        'origin',
        'cookie',
        'authorization',
    ]);
    for (const [name, value] of Object.entries({
        ...channel.headers,
        ...(channel.userAgent ? { 'User-Agent': channel.userAgent } : {}),
        ...(channel.referer ? { Referer: channel.referer } : {}),
        ...(channel.origin ? { Origin: channel.origin } : {}),
    })) {
        if (
            allowed.has(name.toLowerCase()) &&
            typeof value === 'string' &&
            !Array.from(value).some(
                (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127
            )
        )
            headers[name] = value;
    }
    const requests = contents.session.webRequest;
    requests.onBeforeSendHeaders((details, callback) => {
        const outgoing = { ...details.requestHeaders };
        if (details.webContentsId === contents.id) {
            // Do not retain a credential inherited by Chromium across a redirect.
            for (const name of Object.keys(outgoing))
                if (['cookie', 'authorization'].includes(name.toLowerCase()))
                    delete outgoing[name];
        }
        if (
            details.webContentsId === contents.id &&
            new URL(details.url).origin === origin
        ) {
            for (const [name, value] of Object.entries(headers)) {
                for (const old of Object.keys(outgoing))
                    if (old.toLowerCase() === name.toLowerCase())
                        delete outgoing[old];
                outgoing[name] = value;
            }
        }
        callback({ requestHeaders: outgoing });
    });
    requests.onHeadersReceived((details, callback) => {
        const responseHeaders = { ...details.responseHeaders };
        // Only this trusted, bridge-minimal capture page can read these responses.
        if (
            details.webContentsId === contents.id &&
            /^https?:/.test(details.url)
        ) {
            for (const name of Object.keys(responseHeaders))
                if (name.toLowerCase() === 'access-control-allow-origin')
                    delete responseHeaders[name];
            responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        }
        callback({ responseHeaders });
    });
    return () => {
        requests.onBeforeSendHeaders(null);
        requests.onHeadersReceived(null);
    };
}
