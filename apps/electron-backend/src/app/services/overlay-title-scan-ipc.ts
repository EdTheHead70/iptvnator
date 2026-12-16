import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { OverlayTitleScanService } from './overlay-title-scan.service';

export const OVERLAY_TITLE_SCAN = 'OVERLAY_TITLE_SCAN';
export const OVERLAY_TITLE_SCAN_CANCEL = 'OVERLAY_TITLE_SCAN_CANCEL';
export const OVERLAY_TITLE_SCAN_PROGRESS = 'OVERLAY_TITLE_SCAN_PROGRESS';
export const OVERLAY_TITLE_TEST_READ = 'OVERLAY_TITLE_TEST_READ';

export interface OverlayTitleScanRequest {
    channels: readonly OverlayTitleScanChannel[];
    operationId?: string;
    profile?: unknown;
    epgHours?: number;
}

/** Registers the cancellable scan lifecycle without coupling it to storage. */
export function registerOverlayTitleScanIpc(
    service: OverlayTitleScanService | Promise<OverlayTitleScanService> | (() => Promise<OverlayTitleScanService>),
    readTestTitle?: (request: unknown, signal: AbortSignal) => Promise<unknown>,
): void {
    const operations = new Map<string, AbortController>();
    ipcMain.handle(OVERLAY_TITLE_SCAN, async (_event, request: OverlayTitleScanRequest) => {
        // A hidden capture window is single-use; reject overlapping callers
        // instead of aborting or corrupting the active stream capture.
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
        send('started', { total: request.channels.length });
        try {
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
            send(controller.signal.aborted ? 'cancelled' : 'complete', { detected });
            return { operationId, detected, cancelled: controller.signal.aborted };
        } catch (error) {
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
        return readTestTitle(request, new AbortController().signal);
    });
}
