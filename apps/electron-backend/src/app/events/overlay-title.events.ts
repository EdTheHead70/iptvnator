import { ipcMain } from 'electron';
import type { OverlayTitleScanPayload } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../database/connection';
import { OverlayTitleScanner } from '../services/overlay-title-scanner.service';

/**
 * IPC surface for the on-screen title scanner. The renderer owns channel
 * enumeration (it knows the playlist context and EPG lookup keys) and the
 * daily schedule; the main process owns the invisible capture window, OCR
 * and the synthetic EPG writes.
 */
export function registerOverlayTitleEvents(): void {
    const scanner = new OverlayTitleScanner(() => getDatabase());

    ipcMain.handle(
        'OVERLAY_TITLE_SCAN_START',
        (event, payload: OverlayTitleScanPayload) =>
            scanner.start(payload, event.sender),
    );

    ipcMain.handle('OVERLAY_TITLE_SCAN_CANCEL', () => {
        scanner.cancel();
        return { success: true };
    });
}
