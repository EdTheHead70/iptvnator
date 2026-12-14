export interface ServerConnectionSettings {
    enabled: boolean;
    baseUrl: string;
}

export const DEFAULT_SERVER_CONNECTION: Readonly<ServerConnectionSettings> = {
    enabled: false,
    baseUrl: '',
};

/** Accept only HTTP(S) server origins; credentials and query strings are rejected. */
export function normalizeServerBaseUrl(value: unknown): string {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol)) return '';
        if (url.username || url.password || url.search || url.hash) return '';
        return url.toString().replace(/\/$/, '');
    } catch {
        return '';
    }
}

export function normalizeServerConnection(
    value: Partial<ServerConnectionSettings> | null | undefined
): ServerConnectionSettings {
    const baseUrl = normalizeServerBaseUrl(value?.baseUrl);
    return { enabled: value?.enabled === true && !!baseUrl, baseUrl };
}
