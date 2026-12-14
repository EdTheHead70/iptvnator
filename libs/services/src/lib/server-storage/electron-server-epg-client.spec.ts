import { ElectronServerEpgClient } from './electron-server-epg-client';

describe('ElectronServerEpgClient', () => {
    it('uses the server EPG endpoints through the verified connection', async () => {
        const request = jest.fn().mockResolvedValue({ ok: true });
        const client = new ElectronServerEpgClient({ request } as never);
        await client.status();
        await client.programs({ channelIds: ['one'] });
        await client.search({ query: 'news' });
        await client.refresh('https://guide.example.test/xmltv');
        expect(request).toHaveBeenNthCalledWith(1, '/epg/status');
        expect(request).toHaveBeenNthCalledWith(2, '/epg/programs', expect.objectContaining({ method: 'POST' }));
        expect(request).toHaveBeenNthCalledWith(4, '/epg/import', expect.objectContaining({ method: 'POST' }));
    });
});
