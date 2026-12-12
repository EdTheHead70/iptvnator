import {
    epgOffsetMs,
    SYNTHETIC_EPG_SOURCE_URL,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';

/** Leave stored capture instants untouched; present them through the provider-clock API. */
export function captureProgramAtProviderClock<T extends EpgProgram>(
    program: T,
    offsetMinutes: number
): T {
    const offset = epgOffsetMs(offsetMinutes);
    if (!offset || program.sourceUrl !== SYNTHETIC_EPG_SOURCE_URL)
        return program;
    const start = Date.parse(program.start) - offset;
    const stop = Date.parse(program.stop) - offset;
    if (
        !Number.isFinite(new Date(start).getTime()) ||
        !Number.isFinite(new Date(stop).getTime())
    )
        return program;
    return {
        ...program,
        start: new Date(start).toISOString(),
        stop: new Date(stop).toISOString(),
    };
}

export type CaptureProgrammeResult =
    | EpgProgram[]
    | Record<string, EpgProgram | null>
    | Record<string, EpgProgram[]>
    | null;

export function captureResultAtProviderClock<T extends CaptureProgrammeResult>(
    input: T,
    offset: number
): T {
    if (!input) return input;
    if (Array.isArray(input))
        return input.map((program) =>
            captureProgramAtProviderClock(program, offset)
        ) as T;
    const result: Record<string, EpgProgram | EpgProgram[] | null> = {};
    for (const key of Object.keys(input)) {
        const value = input[key];
        result[key] = Array.isArray(value)
            ? value.map((program) =>
                  captureProgramAtProviderClock(program, offset)
              )
            : value
              ? captureProgramAtProviderClock(value, offset)
              : null;
    }
    return result as T;
}
