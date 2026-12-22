import { streamBudget, streamLimitMessage } from './overlay-stream-budget';
import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import {
    OVERLAY_TITLE_SCAN,
    OVERLAY_TITLE_SCAN_CANCEL,
    OVERLAY_TITLE_SCAN_PROGRESS,
    OVERLAY_TITLE_TEST_READ,
    type OverlayTitleScanRequest,
} from '@iptvnator/shared/interfaces';
import { OverlayTitleScanService } from './overlay-title-scan.service';

/** Registers the cancellable scan lifecycle without coupling it to storage. */
export function registerOverlayTitleScanIpc(
    service: OverlayTitleScanService | Promise<OverlayTitleScanService> | (() => Promise<OverlayTitleScanService>),
    readTestTitle?: (request: unknown, signal: AbortSignal) => Promise<unknown>,
): void {
    const operations = new Map<string, AbortController>();
    ipcMain.handle(OVERLAY_TITLE_SCAN, async (_event, request: OverlayTitleScanRequest) => {
        // A hidden capture window is single-use; reject overlapping callers
        // instead of aborting or corrupting the active stream capture.
        if (streamBudget.testing) return { busy: true, testing: true, detected: 0 };
        if (operations.size > 0) return { busy: true, detected: 0 };
        const operationId = request.operationId || randomUUID();
        const controller = new AbortController();
        operations.set(operationId, controller);
        const send = (status: string, extra: Record<string, unknown> = {}) => {
            BrowserWindow.getAllWindows().forEach((window) =>
                window.webContents.send(OVERLAY_TITLE_SCAN_PROGRESS, {
                    operationId,
                    status,
                    ...extra,
                })
            );
        };
        try {
            const singleUrl = request.channels.length === 1 ? request.channels[0].streamUrl : undefined;
            if (singleUrl && request.interruptedSessionId) {
                await streamBudget.waitForScanSlot(request.interruptedSessionId, controller.signal);
                if (streamBudget.testing) return { busy: true, testing: true, detected: 0 };
            }
            return await streamBudget.run(request.maxStreams, singleUrl, controller, async () => {
                send('started', { total: request.channels.length });
                const resolved = typeof service === 'function' ? await service() : await service;
                const detected = await resolved.scan(
                    request.channels,
                    controller.signal,
                    request.profile,
                    request.epgHours,
                    (result) => send('channel', {
                        channel: result.channel.displayName,
                        detected: Boolean(result.title),
                        title: result.title ?? null,
                    }),
                );
                if (controller.signal.reason?.message === streamLimitMessage) throw controller.signal.reason;
                controller.signal.throwIfAborted();
                send('complete', { detected });
                return { operationId, detected, cancelled: controller.signal.aborted };
            });
        } catch (error) {
            if (controller.signal.aborted && controller.signal.reason?.message !== streamLimitMessage) {
                send('cancelled');
                if (streamBudget.testing) return { operationId, cancelled: true, busy: true, testing: true };
                return { operationId, cancelled: true };
            }
            if (controller.signal.reason?.message === streamLimitMessage || (error instanceof Error && error.message === streamLimitMessage)) {
                send('error', { message: streamLimitMessage });
                return { limited: true, cancelled: controller.signal.aborted };
            }
            if (error instanceof Error && error.message === 'Another title capture is running.') {
                send('error', { message: error.message });
                return { busy: true };
            }
            send('error', { message: error instanceof Error ? error.message : 'scan failed' });
            throw error;
        } finally {
            operations.delete(operationId);
        }
    });
    ipcMain.handle(OVERLAY_TITLE_SCAN_CANCEL, (_event, operationId?: string) => {
        if (operationId) operations.get(operationId)?.abort();
        else operations.forEach((controller) => controller.abort());
        return { cancelled: true, operationId };
    });
    ipcMain.handle(OVERLAY_TITLE_TEST_READ, async (_event, request: unknown) => {
        if (!readTestTitle) return { supported: false };
        const input = request as { maxStreams?: number; channel?: { streamUrl?: string } };
        const controller = new AbortController();
        return streamBudget.run(input.maxStreams, input.channel?.streamUrl, controller, async () => {
            const result = await readTestTitle(request, controller.signal);
            controller.signal.throwIfAborted();
            return result;
        });
    });
}
