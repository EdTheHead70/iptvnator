import { readExtinfFields } from './m3u-extinf.util';
/** Trim imported display names without changing source text or EPG IDs. */
export function trimM3uChannelNames<T extends object>(item: T): T {
    const fields = item as { name?: unknown; tvg?: unknown; raw?: string };
    const rawTvg = fields.tvg;
    const rawTvgName =
        rawTvg && typeof rawTvg === 'object' && 'name' in rawTvg
            ? rawTvg.name
            : undefined;
    // The playlist parser truncates tvg-name at an escaped quote and
    // can mistake the next embedded comma for the display label.
    const recovered =
        typeof fields.raw === 'string' && fields.raw.includes(String.raw`\"`)
            ? readExtinfFields(fields.raw)
            : undefined;
    const name =
        typeof fields.name === 'string'
            ? (recovered?.display ?? fields.name).trim()
            : fields.name;
    const tvgName =
        typeof rawTvgName === 'string'
            ? (recovered?.tvgName ?? rawTvgName).trim()
            : rawTvgName;
    const nameChanged = name !== fields.name;
    const tvgNameChanged = rawTvgName !== undefined && tvgName !== rawTvgName;
    if (!nameChanged && !tvgNameChanged) {
        return item;
    }
    return {
        ...item,
        ...(nameChanged ? { name } : {}),
        ...(tvgNameChanged && rawTvg && typeof rawTvg === 'object'
            ? { tvg: { ...rawTvg, name: tvgName } }
            : {}),
    } as T;
}
