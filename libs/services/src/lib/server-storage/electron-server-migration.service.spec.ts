import { ElectronServerMigrationService } from './electron-server-migration.service';

describe('ElectronServerMigrationService', () => {
    const playlists = [{ _id: 'one' }, { _id: 'two' }] as never[];

    it('copies local documents to the verified server', async () => {
        const remote = { dbUpsertAppPlaylists: jest.fn().mockResolvedValue({}), dbDeletePlaylist: jest.fn() };
        const service = new ElectronServerMigrationService({ documentStore: () => remote } as never);
        const local = { dbGetAppPlaylists: jest.fn().mockResolvedValue(playlists) } as never;
        await expect(service.migrate(local)).resolves.toEqual({ migrated: 2, rolledBack: false });
        expect(remote.dbUpsertAppPlaylists).toHaveBeenCalledWith(playlists);
    });

    it('removes attempted documents when the copy fails', async () => {
        const remote = { dbUpsertAppPlaylists: jest.fn().mockRejectedValue(new Error('full')), dbDeletePlaylist: jest.fn().mockResolvedValue({}) };
        const service = new ElectronServerMigrationService({ documentStore: () => remote } as never);
        await expect(service.migrate({ dbGetAppPlaylists: jest.fn().mockResolvedValue(playlists) } as never)).rejects.toMatchObject({ migrationRolledBack: true });
        expect(remote.dbDeletePlaylist).toHaveBeenCalledTimes(2);
    });
});
