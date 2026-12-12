import { installCaptureHeaders } from './overlay-capture-headers';
import type { WebContents } from 'electron';

describe('capture session headers', () => {
    it('keeps provider credentials on the exact stream origin and restores listeners on cleanup', () => {
        let before: (
            details: unknown,
            callback: (result: unknown) => void
        ) => void;
        const webRequest = {
            onBeforeSendHeaders: jest.fn((handler) => {
                before = handler;
            }),
            onHeadersReceived: jest.fn(),
        };
        const contents = {
            id: 7,
            session: { webRequest },
        } as unknown as WebContents;
        const cleanup = installCaptureHeaders(contents, {
            channelKey: 'example',
            displayName: 'Example',
            streamUrl: 'https://stream.example/live',
            headers: {
                Cookie: 'synthetic-cookie',
                Authorization: 'Bearer synthetic-token',
                'X-Untrusted': 'ignored',
            },
            userAgent: 'Example Agent',
        });
        const callback = jest.fn();
        before!(
            {
                webContentsId: 7,
                url: 'https://stream.example/segment',
                requestHeaders: {},
            },
            callback
        );
        expect(callback).toHaveBeenLastCalledWith({
            requestHeaders: {
                Cookie: 'synthetic-cookie',
                Authorization: 'Bearer synthetic-token',
                'User-Agent': 'Example Agent',
            },
        });
        before!(
            {
                webContentsId: 7,
                url: 'https://other.example/segment',
                requestHeaders: {
                    Cookie: 'synthetic-cookie',
                    Authorization: 'Bearer synthetic-token',
                },
            },
            callback
        );
        expect(callback).toHaveBeenLastCalledWith({ requestHeaders: {} });
        cleanup();
        expect(webRequest.onBeforeSendHeaders).toHaveBeenLastCalledWith(null);
        expect(webRequest.onHeadersReceived).toHaveBeenLastCalledWith(null);
    });
});
