import { Injectable } from '@angular/core';
import type { ElectronServerConnectionService } from './electron-server-connection.service';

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
}
