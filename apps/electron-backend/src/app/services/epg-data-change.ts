import { BrowserWindow } from 'electron';

/** A committed guide/mapping change retires renderer caches and refills open guides. */
export function notifyEpgDataChanged(): void {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('EPG_DATA_CHANGED');
    }
}
