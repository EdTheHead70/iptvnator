const GROUP_KEY_PREFIX = 'm3u-last-group:';
const CHANNEL_KEY_PREFIX = 'm3u-last-channel:';

function read(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function write(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Storage is optional (private browsing and the PWA can deny it).
    }
}

export function restoreLastGroup(playlistId: string): string | null {
    return read(`${GROUP_KEY_PREFIX}${playlistId}`);
}

export function persistLastGroup(playlistId: string, groupKey: string): void {
    write(`${GROUP_KEY_PREFIX}${playlistId}`, groupKey);
}

export function persistLastChannel(playlistId: string, channelUrl: string): void {
    write(`${CHANNEL_KEY_PREFIX}${playlistId}`, channelUrl);
}

export function restoreLastChannel(playlistId: string): string | null {
    return read(`${CHANNEL_KEY_PREFIX}${playlistId}`);
}
