import { Injectable, signal } from '@angular/core';
import type {
    ServerConnectionSettings,
    ServerInstanceInfo,
} from '@iptvnator/shared/interfaces';
import { normalizeServerConnection } from '@iptvnator/shared/interfaces';
import { ServerApiClient } from './server-api-client';
import { ServerPlaylistDocumentStore } from './server-playlist-document-store';
import type { PlaylistStorageBackend } from '../playlist-storage-backend';

export type ElectronServerConnectionState =
    | 'disconnected'
    | 'checking'
    | 'connected'
    | 'offline'
    | 'unauthorized';

/** Phase 4 connection seam; playlist/EPG routing can depend on this state. */
@Injectable({ providedIn: 'root' })
export class ElectronServerConnectionService {
    private readonly stateSignal = signal<ElectronServerConnectionState>('disconnected');
    private readonly instanceSignal = signal<ServerInstanceInfo | null>(null);
    private settings: ServerConnectionSettings = { enabled: false, baseUrl: '' };
    private accessTokenValue: string | null = null;
    private apiClient: ServerApiClient | null = null;

    readonly state = this.stateSignal.asReadonly();
    readonly instance = this.instanceSignal.asReadonly();

    configure(value: Partial<ServerConnectionSettings>): void {
        this.settings = normalizeServerConnection(value);
        if (!this.settings.enabled) this.disconnect();
    }

    /** Token is kept in memory until an OS-keychain bridge is available. */
    setAccessToken(token: string | null): void {
        this.accessTokenValue = token?.trim() || null;
        this.apiClient = null;
    }

    /** Persists the verified token through Electron's existing safeStorage bridge. */
    async persistCredentials(): Promise<boolean> {
        const instance = this.instanceSignal();
        const bridge = typeof window !== 'undefined' ? window.electron : undefined;
        if (!instance || !this.accessTokenValue || !bridge?.sourceSyncConfigure) return false;
        await bridge.sourceSyncConfigure(
            this.settings.baseUrl,
            this.accessTokenValue,
            false,
            instance.instanceId ?? undefined
        );
        return true;
    }

    async disconnectPersisted(): Promise<void> {
        const bridge = typeof window !== 'undefined' ? window.electron : undefined;
        await bridge?.sourceSyncDisconnect?.();
        this.disconnect();
    }

    async connect(fetchFn: typeof fetch = fetch): Promise<ServerInstanceInfo | null> {
        if (!this.settings.enabled) return null;
        this.stateSignal.set('checking');
        try {
            const response = await fetchFn(`${this.settings.baseUrl}/v1/instance`, {
                cache: 'no-store',
                headers: this.accessTokenValue
                    ? { Authorization: `Bearer ${this.accessTokenValue}` }
                    : undefined,
                signal: AbortSignal.timeout(10_000),
            });
            if (response.status === 401) {
                this.stateSignal.set('unauthorized');
                return null;
            }
            if (!response.ok) throw new Error(`Server returned ${response.status}`);
            const instance = (await response.json()) as ServerInstanceInfo;
            if (instance.service !== 'iptvnator' || instance.storage !== 'server') {
                throw new Error('The server does not provide IPTVnator storage.');
            }
            this.instanceSignal.set(instance);
            this.stateSignal.set('connected');
            this.apiClient = this.createApiClient();
            return instance;
        } catch {
            this.stateSignal.set('offline');
            return null;
        }
    }

    /** Server-backed playlist store once the instance has been verified. */
    documentStore(): ServerPlaylistDocumentStore | null {
        return this.apiClient ? new ServerPlaylistDocumentStore(this.apiClient) : null;
    }

    /** Install the verified store; callers invoke this only after connect(). */
    installInto(backend: PlaylistStorageBackend): boolean {
        const store = this.documentStore();
        if (!store || this.stateSignal() !== 'connected') return false;
        backend.useServerStore(store);
        return true;
    }

    private createApiClient(): ServerApiClient {
        return new ServerApiClient({
            baseUrl: this.settings.baseUrl,
            status: {
                reportSuccess: () => undefined,
                reportOffline: () => this.stateSignal.set('offline'),
                reportAccessDenied: () => this.stateSignal.set('unauthorized'),
            },
            accessToken: () => this.accessTokenValue,
        });
    }

    async request<T>(path: string, init: RequestInit = {}, fetchFn: typeof fetch = fetch): Promise<T> {
        if (this.stateSignal() !== 'connected') throw new Error('Server is not connected.');
        const response = await fetchFn(`${this.settings.baseUrl}/v1${path}`, {
            ...init,
            cache: 'no-store',
            headers: {
                ...(this.accessTokenValue ? { Authorization: `Bearer ${this.accessTokenValue}` } : {}),
                ...(init.headers ?? {}),
            },
        });
        if (response.status === 401) {
            this.stateSignal.set('unauthorized');
            throw new Error('Server authorization required.');
        }
        if (!response.ok) throw new Error(`Server returned ${response.status}`);
        return (await response.json()) as T;
    }

    disconnect(): void {
        this.accessTokenValue = null;
        this.apiClient = null;
        this.instanceSignal.set(null);
        this.stateSignal.set('disconnected');
    }
}
