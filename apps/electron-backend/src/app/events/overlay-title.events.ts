import { ipcMain } from 'electron';
import type {
    OverlayTitleProfile,
} from '@iptvnator/playback/overlay-title';
import { LOWER_LEFT_BAND_PROFILE } from '@iptvnator/playback/overlay-title';
import type {
    OverlayTitleScanChannel,
    OverlayTitleScanPayload as BridgePayload,
} from '@iptvnator/shared/interfaces';
import { getDatabase } from '../database/connection';
import { OverlayTitleScanner } from '../services/overlay-title-scanner.service';

/**
 * IPC surface for the on-screen title scanner and its crop configurator.
 * The renderer owns channel enumeration (it knows the playlist context and
 * EPG lookup keys), the per-playlist profile, and the daily schedule; the
 * main process owns the invisible capture window, OCR and EPG writes.
 */
export function registerOverlayTitleEvents(): void {
    const scanner = new OverlayTitleScanner(() => getDatabase());

    ipcMain.handle(
        'OVERLAY_TITLE_SCAN_START',
        (event, payload: BridgePayload) => scanner.start(payload, event.sender),
    );

    ipcMain.handle('OVERLAY_TITLE_SCAN_CANCEL', () => {
        scanner.cancel();
        return { success: true };
    });

    ipcMain.handle(
        'OVERLAY_TITLE_PREVIEW_FRAME',
        async (
            _event,
            payload: {
                channel: OverlayTitleScanChannel;
                profile?: OverlayTitleProfile;
            },
        ) => {
            const profile = payload.profile ?? LOWER_LEFT_BAND_PROFILE;
            return scanner.previewFrame(payload.channel, profile);
        },
    );

    ipcMain.handle(
        'OVERLAY_TITLE_TEST_READ',
        async (
            _event,
            payload: {
                channel: OverlayTitleScanChannel;
                profile?: OverlayTitleProfile;
            },
        ) => {
            const profile = payload.profile ?? LOWER_LEFT_BAND_PROFILE;
            return scanner.testRead(payload.channel, profile);
        },
    );
}
