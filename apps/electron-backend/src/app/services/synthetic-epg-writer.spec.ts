import { SyntheticEpgWriter } from './synthetic-epg-writer';

describe('SyntheticEpgWriter', () => {
    it('persists generated hourly programs under the dedicated source', async () => {
        const persist = jest.fn().mockResolvedValue(undefined);
        const writer = new SyntheticEpgWriter(persist);
        const programs = await writer.writeTitle(
            { channel: 'demo-channel', title: 'Demo title' },
            new Date('2026-01-02T10:37:00.000Z'),
            2,
        );
        expect(programs).toHaveLength(2);
        expect(persist).toHaveBeenCalledWith(
            'synthetic://on-screen-titles',
            programs,
            undefined,
        );
    });
});
