// Minimal preload for the hidden capture window: exposes exactly the
// request/reply pair the main-process scanner uses. No Node, no app APIs.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('overlayCapture', {
    onRequest: (
        handler: (request: { streamUrl: string; profile: unknown }) => void,
    ) => {
        ipcRenderer.on('OVERLAY_CAPTURE_REQUEST', (_event, request) =>
            handler(request),
        );
    },
    sendFrames: (reply: unknown) =>
        ipcRenderer.send('OVERLAY_CAPTURE_FRAMES', reply),
});
