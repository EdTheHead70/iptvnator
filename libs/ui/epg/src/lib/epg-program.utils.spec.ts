import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    areProgramsSame,
    deduplicateProgramsByTimeSlot,
    getProgramDateKey,
    getProgramTimeMs,
    isProgramFinished,
} from './epg-program.utils';

const PROGRAM = {
    start: '2026-06-28T23:30:00.000Z',
    stop: '2026-06-29T00:30:00.000Z',
    channel: 'channel',
    title: 'Program',
    desc: null,
    category: null,
};

const STOP_MS = Date.parse(PROGRAM.stop);

function epgProgram(overrides: Partial<EpgProgram> = {}): EpgProgram {
    return { ...PROGRAM, ...overrides } as EpgProgram;
}

describe('epg-program.utils', () => {
    it('preserves raw time with the default offset', () => {
        expect(getProgramTimeMs(PROGRAM.start)).toBe(Date.parse(PROGRAM.start));
    });

    it('shifts ISO and numeric timestamps in display time', () => {
        expect(getProgramTimeMs(PROGRAM.start, null, 60)).toBe(
            Date.parse(PROGRAM.start) + 60 * 60_000
        );
        expect(getProgramTimeMs(PROGRAM.start, 1_000, -30)).toBe(
            1_000_000 - 30 * 60_000
        );
    });

    it('treats a programme as finished only once it has ended', () => {
        const program = epgProgram();
        expect(isProgramFinished(program, STOP_MS - 1)).toBe(false);
        expect(isProgramFinished(program, STOP_MS)).toBe(true);
        expect(isProgramFinished(program, STOP_MS + 1)).toBe(true);
    });

    it('prefers the stop timestamp over an ISO value with a provider offset', () => {
        const program = epgProgram({
            stop: '2026-06-29T02:30:00.000+02:00',
            stopTimestamp: STOP_MS / 1000,
        });
        expect(isProgramFinished(program, STOP_MS)).toBe(true);
        expect(isProgramFinished(program, STOP_MS - 1)).toBe(false);
    });

    it('treats an unparsable stop time as not finished', () => {
        expect(
            isProgramFinished(
                epgProgram({ stop: 'not-a-date', stopTimestamp: null }),
                STOP_MS
            )
        ).toBe(false);
    });

    it('shifts date keys across midnight', () => {
        expect(getProgramDateKey(PROGRAM.start, null, 60)).toBe('2026-06-29');
    });

    it('uses shifted times consistently for equality and deduplication', () => {
        const equivalent = {
            ...PROGRAM,
            start: '2026-06-29T00:30:00.000Z',
            stop: '2026-06-29T01:30:00.000Z',
        };
        expect(areProgramsSame(PROGRAM, equivalent, 60)).toBe(false);
        expect(
            deduplicateProgramsByTimeSlot([PROGRAM, PROGRAM], 60)
        ).toHaveLength(1);
    });
});
