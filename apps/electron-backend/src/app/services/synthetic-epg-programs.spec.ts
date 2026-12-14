import { createSyntheticHourlyPrograms } from './synthetic-epg-programs';

describe('createSyntheticHourlyPrograms', () => {
    it('creates a repeated hourly window without inventing start times', () => {
        const programs = createSyntheticHourlyPrograms(
            { channel: 'demo-channel', title: 'Demo title' },
            new Date('2026-01-02T10:37:00.000Z'),
            3,
        );
        expect(programs.map(({ start, stop }) => [start, stop])).toEqual([
            ['2026-01-02T10:00:00.000Z', '2026-01-02T11:00:00.000Z'],
            ['2026-01-02T11:00:00.000Z', '2026-01-02T12:00:00.000Z'],
            ['2026-01-02T12:00:00.000Z', '2026-01-02T13:00:00.000Z'],
        ]);
        expect(programs.every(({ title, channel }) =>
            title === 'Demo title' && channel === 'demo-channel')).toBe(true);
    });
});
