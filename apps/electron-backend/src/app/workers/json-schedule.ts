import { Readable } from 'stream';
import { parseXtreamServerLocalDateTime } from '@iptvnator/shared/interfaces';

import type { ScheduleProfile } from './json-schedule-profile';

function read(value: unknown, path: string): unknown {
    for (const key of path.split('.')) {
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
            return undefined;
        value = (value as Record<string, unknown>)[key];
    }
    return value;
}

function time(value: unknown, timezone: string): number | null {
    const raw = text(value);
    if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
        const ms = Date.parse(raw);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
    }
    return parseXtreamServerLocalDateTime(raw, timezone);
}

function text(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number'
        ? String(value).trim()
        : '';
}

function escapeXml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
}

function timestamp(seconds: number): string {
    return (
        new Date(seconds * 1000)
            .toISOString()
            .slice(0, 19)
            .replace(/[-T:]/g, '') + ' +0000'
    );
}

interface Listing {
    title: string;
    category: string;
    description: string;
    end: number | null;
}

export async function scheduleXmltv(
    source: Readable,
    profile: ScheduleProfile,
    capture?: (snapshot: import('./schedule-storage').ScheduleSnapshot) => void
): Promise<Readable> {
    // Bound the decompressed body before parsing the schedule as a whole.
    let body = '';
    for await (const chunk of source.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 2_000_000) throw new Error('JSON schedule too large');
    }
    let data: unknown;
    try {
        data = JSON.parse(body);
    } catch {
        throw new Error('Invalid schedule JSON');
    }
    const rows = profile.rows ? read(data, profile.rows) : data;
    if (!Array.isArray(rows)) throw new Error('Missing JSON schedule');
    const channels = new Map<
        string,
        { name: string; events: Map<number, Listing> }
    >();
    if (rows.length > 50000) throw new Error('Too many schedule rows');
    const assignments = new Map<string, Set<number>>();
    const disabled = new Set<string>();
    let rowNumber = 0;
    let count = 0;
    for (const row of rows) {
        rowNumber++;
        if (!row || typeof row !== 'object') continue;
        const title = profile.title
            .map((path) => text(read(row, path)))
            .filter(Boolean)
            .join(profile.separator);
        const start = time(read(row, profile.start), profile.timezone);
        if (!title || start === null) continue;
        const end = profile.end
            ? time(read(row, profile.end), profile.timezone)
            : null;
        const category = profile.category
            ? text(read(row, profile.category))
            : '';
        const description = profile.description
            ? text(read(row, profile.description))
            : '';
        for (const { field, id: region, label } of profile.channels) {
            const raw = field ? text(read(row, field)) : '';
            const paired =
                profile.providers &&
                region === 'cogeco' &&
                /^\d+(?:\s*\/\s*\d+)+$/.test(raw);
            for (const part of paired ? raw.split('/') : [raw]) {
                const code = part.trim();
                if (field && (!code || /^N\/?A$/i.test(code))) continue;
                if (++count > 100000 || code.length > 256)
                    throw new Error('JSON schedule exceeds import limits');
                const id = [profile.id, region, encodeURIComponent(code)]
                    .filter(Boolean)
                    .join('.');
                if (profile.providers) {
                    const provider = field?.startsWith('rog_')
                        ? 'rogers'
                        : region;
                    const indices = assignments.get(id) ?? new Set<number>();
                    indices.add(rowNumber);
                    assignments.set(id, indices);
                    if (
                        !profile.providers.some(
                            (p) => p.toLowerCase() === provider
                        )
                    ) {
                        if (provider === 'rogers') disabled.add(id);
                        continue;
                    }
                }
                let channel = channels.get(id);
                if (!channel) {
                    channel = {
                        name: [label, code].filter(Boolean).join(' '),
                        events: new Map(),
                    };
                    channels.set(id, channel);
                }
                channel.events.set(start, {
                    title,
                    category,
                    description,
                    end,
                });
            }
        }
    }
    if (!channels.size) throw new Error('No usable schedule listings');
    const xml = ['<?xml version="1.0" encoding="UTF-8"?><tv>'];
    for (const [id, { name }] of channels) {
        xml.push(
            `<channel id="${id}"><display-name>${escapeXml(name)}</display-name></channel>`
        );
    }
    for (const [id, { events }] of channels) {
        const sorted = [...events].sort(([a], [b]) => a - b);
        sorted.forEach(([start, { title, category, description, end }], i) => {
            // Some sources only supply starts. Avoid filling overnight gaps.
            const stop = Math.min(
                end !== null && end > start
                    ? end
                    : start + profile.durationMinutes * 60,
                sorted[i + 1]?.[0] ?? Infinity
            );
            xml.push(
                `<programme channel="${id}" start="${timestamp(start)}" stop="${timestamp(stop)}">` +
                    `<title>${escapeXml(title)}</title>` +
                    (description
                        ? `<desc>${escapeXml(description)}</desc>`
                        : '') +
                    (category
                        ? `<category>${escapeXml(category)}</category>`
                        : '') +
                    '</programme>'
            );
        });
    }
    xml.push('</tv>');
    const guide = xml.join('\n');
    // Match the complete set of feed rows, never just a number or one shared event.
    const replacements = new Map<string, string>();
    if (disabled.size) {
        const bySchedule = new Map<string, string>();
        for (const id of channels.keys()) {
            const key = [...assignments.get(id)!].join(',');
            const previous = bySchedule.get(key);
            if (!previous || id.startsWith('ssp.eastlink.'))
                bySchedule.set(key, id);
        }
        for (const id of disabled) {
            const match = bySchedule.get([...assignments.get(id)!].join(','));
            if (match) replacements.set(id, match);
        }
    }
    capture?.({
        json: body,
        xml: guide,
        ...(replacements.size ? { replacements } : {}),
    });
    return Readable.from([guide]);
}
