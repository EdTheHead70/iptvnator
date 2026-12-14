import { Injectable } from '@angular/core';
import { ElectronServerConnectionService } from './electron-server-connection.service';

/** Thin server EPG transport; response shapes remain owned by the EPG contract. */
@Injectable({ providedIn: 'root' })
export class ElectronServerEpgClient {
    constructor(private readonly connection: ElectronServerConnectionService) {}

    status<T = unknown>(): Promise<T> {
        return this.connection.request<T>('/epg/status');
    }

    programs<T = unknown>(query: Record<string, unknown>): Promise<T> {
        return this.connection.request<T>('/epg/programs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(query),
        });
    }

    search<T = unknown>(query: Record<string, unknown>): Promise<T> {
        return this.connection.request<T>('/epg/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(query),
        });
    }

    refresh<T = unknown>(sourceUrl: string): Promise<T> {
        return this.connection.request<T>('/epg/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceUrl }),
        });
    }

    mapping<T = unknown>(channelKey: string): Promise<T> {
        return this.connection.request<T>(`/epg/mappings/${encodeURIComponent(channelKey)}`);
    }

    mappings<T = unknown>(channelKeys: string[]): Promise<T> {
        return this.connection.request<T>('/epg/mappings/batch', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ channelKeys }),
        });
    }

    saveMapping<T = unknown>(channelKey: string, value: unknown): Promise<T> {
        return this.connection.request<T>(`/epg/mappings/${encodeURIComponent(channelKey)}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(value),
        });
    }

    deleteMapping<T = unknown>(channelKey: string): Promise<T> {
        return this.connection.request<T>(`/epg/mappings/${encodeURIComponent(channelKey)}`, { method: 'DELETE' });
    }

    cancel<T = unknown>(sourceUrl: string): Promise<T> {
        return this.connection.request<T>('/epg/cancel', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceUrl }),
        });
    }
}
