import { captureProgramAtProviderClock } from './epg-capture-clock';
import {
    epgDisplayTimeMs,
    epgProviderClockMs,
    SYNTHETIC_EPG_SOURCE_URL,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';

it.each([-60, 60])(
    'keeps capture time fixed on screen with a %s minute guide correction',
    (offset) => {
        const original = {
            start: '2026-01-01T12:00:00.000Z',
            stop: '2026-01-01T13:00:00.000Z',
            title: 'Example Film',
            channel: 'example',
            sourceUrl: SYNTHETIC_EPG_SOURCE_URL,
        } as EpgProgram;
        const adapted = captureProgramAtProviderClock(original, offset);
        expect(epgDisplayTimeMs(Date.parse(adapted.start), offset)).toBe(
            Date.parse(original.start)
        );
        const now = epgProviderClockMs(
            Date.parse('2026-01-01T12:30:00Z'),
            offset
        );
        expect(Date.parse(adapted.start)).toBeLessThanOrEqual(now);
        expect(Date.parse(adapted.stop)).toBeGreaterThan(now);
        expect(original.start).toBe('2026-01-01T12:00:00.000Z');
        expect(
            captureProgramAtProviderClock(
                { ...original, sourceUrl: 'https://guide.example/epg.xml' },
                offset
            ).start
        ).toBe(original.start);
    }
);
