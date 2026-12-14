import { Injectable, Optional } from '@angular/core';
import type { PlaylistDocumentStore } from '../playlist-storage-backend';
import { PlaylistStorageBackend } from '../playlist-storage-backend';
import { ElectronServerConnectionService } from './electron-server-connection.service';

export interface ServerMigrationResult {
    readonly migrated: number;
    readonly rolledBack: boolean;
}

/** Copies local playlist documents only into an already verified server. */
@Injectable({ providedIn: 'root' })
export class ElectronServerMigrationService {
    constructor(
        private readonly connection: ElectronServerConnectionService,
        @Optional() private readonly backend?: PlaylistStorageBackend
    ) {}

    async migrateLocal(): Promise<ServerMigrationResult> {
        const local = this.backend?.localDocumentStore();
        if (!local) throw new Error('Local Electron storage is unavailable.');
        return this.migrate(local);
    }

    async migrate(local: PlaylistDocumentStore): Promise<ServerMigrationResult> {
        const remote = this.connection.documentStore();
        if (!remote) throw new Error('Server connection is not verified.');
        const playlists = await local.dbGetAppPlaylists();
        if (!playlists.length) return { migrated: 0, rolledBack: false };
        try {
            await remote.dbUpsertAppPlaylists(playlists);
            return { migrated: playlists.length, rolledBack: false };
        } catch (error) {
            // Remove only documents that this migration attempted to create.
            for (const playlist of playlists) {
                try {
                    await remote.dbDeletePlaylist(playlist._id);
                } catch {
                    // Preserve the original failure; the caller can retry safely.
                }
            }
            throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
                migrationRolledBack: true,
            });
        }
    }
}
