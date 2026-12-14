import { Injectable, signal } from '@angular/core';
import type {
    ServerConnectionSettings,
    ServerInstanceInfo,
} from '@iptvnator/shared/interfaces';
import { normalizeServerConnection } from '@iptvnator/shared/interfaces';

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

    readonly state = this.stateSignal.asReadonly();
    readonly instance = this.instanceSignal.asReadonly();

    configure(value: Partial<ServerConnectionSettings>): void {
        this.settings = normalizeServerConnection(value);
        if (!this.settings.enabled) this.disconnect();
    }

    async connect(fetchFn: typeof fetch = fetch): Promise<ServerInstanceInfo | null> {
        if (!this.settings.enabled) return null;
        this.stateSignal.set('checking');
        try {
            const response = await fetchFn(`${this.settings.baseUrl}/v1/instance`, {
                cache: 'no-store',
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
            return instance;
        } catch {
            this.stateSignal.set('offline');
            return null;
        }
    }

    disconnect(): void {
        this.instanceSignal.set(null);
        this.stateSignal.set('disconnected');
    }
}
