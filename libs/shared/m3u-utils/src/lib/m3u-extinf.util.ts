/** Parse only EXTINF metadata. A comma inside a quoted value is not the title separator. */
export function readExtinfFields(raw?: string) {
    const header = raw?.match(/^#EXTINF:[^\r\n]*/im)?.[0];
    if (!header) return undefined;
    const fields: { type?: string; tvgName?: string; display?: string } = {};
    const tokens =
        /,|\s([\w-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s,"']+))/g;
    let match: RegExpExecArray | null;
    while ((match = tokens.exec(header)) !== null) {
        if (match[0] === ',') {
            fields.display = header.slice(tokens.lastIndex);
            break;
        }
        const key = match[1].toLowerCase();
        if (key === 'type')
            fields.type ??= (match[2] ?? match[3] ?? match[4])
                .trim()
                .toLowerCase();
        if (key === 'tvg-name')
            fields.tvgName ??= (match[2] ?? match[3] ?? match[4]).replace(
                /\\(["'\\])/g,
                '$1'
            );
    }
    return fields;
}
