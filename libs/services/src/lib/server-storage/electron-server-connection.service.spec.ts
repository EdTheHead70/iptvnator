import { ElectronServerConnectionService } from './electron-server-connection.service';

const instance = {
    service: 'iptvnator' as const,
    apiVersion: 1,
    instanceId: 'test-instance',
    storage: 'server' as const,
    auth: 'none' as const,
};

describe('ElectronServerConnectionService', () => {
    it('connects only to a server-storage instance', async () => {
        const service = new ElectronServerConnectionService();
        service.configure({ enabled: true, baseUrl: 'https://server.test' });
        const fetchFn = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => instance,
        });
        await expect(service.connect(fetchFn)).resolves.toEqual(instance);
        expect(service.state()).toBe('connected');
        expect(service.documentStore()).not.toBeNull();
    });

    it('reports unauthorized and offline states', async () => {
        const service = new ElectronServerConnectionService();
        service.configure({ enabled: true, baseUrl: 'https://server.test' });
        await service.connect(jest.fn().mockResolvedValue({ ok: false, status: 401 }));
        expect(service.state()).toBe('unauthorized');
        await service.connect(jest.fn().mockRejectedValue(new Error('offline')));
        expect(service.state()).toBe('offline');
    });

    it('sends an in-memory access token without persisting it', async () => {
        const service = new ElectronServerConnectionService();
        service.configure({ enabled: true, baseUrl: 'https://server.test' });
        service.setAccessToken('secret');
        const fetchFn = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => instance });
        await service.connect(fetchFn);
        expect(fetchFn.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer secret' });
        service.disconnect();
        expect(service.state()).toBe('disconnected');
    });

    it('installs the server document store only after verification', async () => {
        const service = new ElectronServerConnectionService();
        const backend = { useServerStore: jest.fn() } as never;
        expect(service.installInto(backend)).toBe(false);
        service.configure({ enabled: true, baseUrl: 'https://server.test' });
        await service.connect(jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => instance }));
        expect(service.installInto(backend)).toBe(true);
        expect((backend as { useServerStore: jest.Mock }).useServerStore).toHaveBeenCalledTimes(1);
    });
});
