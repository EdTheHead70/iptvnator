import type { Channel } from '@iptvnator/shared/interfaces';

function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
}

export function isSameChannelEntry(a: Channel, b: Channel): boolean {
    const { epgParams: _a, ...left } = a;
    const { epgParams: _b, ...right } = b;
    return stable(left) === stable(right);
}
