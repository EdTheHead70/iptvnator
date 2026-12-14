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
    });

    it('reports unauthorized and offline states', async () => {
        const service = new ElectronServerConnectionService();
        service.configure({ enabled: true, baseUrl: 'https://server.test' });
        await service.connect(jest.fn().mockResolvedValue({ ok: false, status: 401 }));
        expect(service.state()).toBe('unauthorized');
        await service.connect(jest.fn().mockRejectedValue(new Error('offline')));
        expect(service.state()).toBe('offline');
    });
});
