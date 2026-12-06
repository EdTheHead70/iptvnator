import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    SETTINGS_SECTION_DEFINITIONS,
    SETTINGS_SEARCH_ENTRIES,
} from '@iptvnator/workspace/shell/util/settings-search';

/**
 * The settings search index is hand-maintained next to templates whose
 * labels are hard-coded translate keys. This spec keeps the two in step: a
 * new settings row without an index entry (or a renamed key) fails here
 * instead of silently becoming unsearchable.
 */
interface TemplateRow {
    file: string;
    page: string;
    id: string | null;
    labelKey: string | null;
    descriptionKey: string | null;
}

// The web jest config runs as ESM, so there is no `__dirname` here.
const SETTINGS_DIR = resolve(process.cwd(), 'apps/web/src/app/settings');
const EN = JSON.parse(
    readFileSync(join(SETTINGS_DIR, '../../assets/i18n/en.json'), 'utf8')
);
const TEMPLATES = new Map(
    readdirSync(SETTINGS_DIR)
        .filter((file) =>
            /^settings-.+-section\.component\.html$/.test(file)
        )
        .map((file) => [
            file,
            readFileSync(join(SETTINGS_DIR, file), 'utf8'),
        ])
);
const SECTION_PAGES = new Set(
    SETTINGS_SECTION_DEFINITIONS.map((section) => section.id)
);
const SECTION_SUFFIX = '-section.component.html';

function sectionIdOf(file: string): string {
    return file.slice('settings-'.length, -SECTION_SUFFIX.length);
}

/**
 * A section component can be rendered inside another page: the stream
 * testing card is part of the playback page, so its rows belong to
 * `playback` and not to a page of their own.
 */
function owningPage(file: string): string | null {
    const id = sectionIdOf(file);
    if (SECTION_PAGES.has(id)) {
        return id;
    }
    for (const page of SECTION_PAGES) {
        const parent = TEMPLATES.get(`settings-${page}${SECTION_SUFFIX}`);
        if (parent?.includes(`<app-settings-${id}-section`)) {
            return page;
        }
    }
    return null;
}

/** Description a nested card renders above its rows, in place of per-row ones. */
function cardDescriptionKey(file: string): string | null {
    const header = TEMPLATES.get(file)?.split('settings-section__header')[1];
    return (
        header?.match(/<p[^>]*>\s*\{\{\s*'(SETTINGS\.[A-Z0-9_.]+)'/)?.[1] ??
        null
    );
}

/**
 * Reveal anchors: any element carrying `data-setting-id` (rows, but also
 * the About cards and footer), plus every `setting-item` row so a titled
 * row without an anchor is caught too.
 */
function readTemplateRows(): TemplateRow[] {
    const rows: TemplateRow[] = [];

    for (const [file, html] of TEMPLATES) {
        const page = owningPage(file) ?? sectionIdOf(file);
        const nested = page !== sectionIdOf(file);
        // Row containers only: `setting-item` itself, not `__meta` etc.
        const starts = [
            ...html.matchAll(
                /<\w+\b(?:[^>]*class="setting-item(?:\s[^"]*)?"|[^>]*data-setting-id=")/g
            ),
        ];
        starts.forEach((match, index) => {
            const end = starts[index + 1]?.index ?? html.length;
            const chunk = html.slice(match.index, end);
            const tag = chunk.slice(0, chunk.indexOf('>') + 1);
            const meta = chunk.split('setting-item__control')[0];
            const descriptionKey =
                meta.match(
                    /<p[^>]*>\s*\{\{\s*'(SETTINGS\.[A-Z0-9_.]+)'/
                )?.[1] ?? (nested ? cardDescriptionKey(file) : null);
            rows.push({
                file,
                page,
                id: tag.match(/data-setting-id="([^"]+)"/)?.[1] ?? null,
                labelKey:
                    chunk.match(
                        /<h4[^>]*>\s*\{\{\s*'(SETTINGS\.[A-Z0-9_.]+)'/
                    )?.[1] ?? null,
                descriptionKey,
            });
        });
    }
    return rows;
}

function translationExists(key: string): boolean {
    return (
        typeof key
            .split('.')
            .reduce<unknown>(
                (node, part) =>
                    node && typeof node === 'object'
                        ? (node as Record<string, unknown>)[part]
                        : undefined,
                EN
            ) === 'string'
    );
}

describe('settings search registry', () => {
    const rows = readTemplateRows();
    const titledRows = rows.filter((row) => row.labelKey !== null);
    const byId = new Map(SETTINGS_SEARCH_ENTRIES.map((e) => [e.id, e]));

    it('finds the settings rows in the section templates', () => {
        expect(titledRows.length).toBeGreaterThan(40);
    });

    it('anchors every titled settings row with a registered id', () => {
        const missing = titledRows
            .filter((row) => !row.id || !byId.has(row.id))
            .map((row) => `${row.file}: ${row.labelKey}`);

        expect(missing).toEqual([]);
    });

    it('registers every anchored row exactly once', () => {
        const templateIds = rows.flatMap((row) => (row.id ? [row.id] : []));

        expect(new Set(templateIds).size).toBe(templateIds.length);
        expect(templateIds.slice().sort()).toEqual(
            SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id).sort()
        );
    });

    it('indexes the same title and description the row renders', () => {
        const mismatches = titledRows.flatMap((row) => {
            const entry = row.id ? byId.get(row.id) : undefined;
            if (!entry) {
                return [];
            }
            const problems: string[] = [];
            if (entry.labelKey !== row.labelKey) {
                problems.push(`${row.id}: label ${row.labelKey}`);
            }
            if (entry.descriptionKey !== (row.descriptionKey ?? undefined)) {
                problems.push(`${row.id}: description ${row.descriptionKey}`);
            }
            if (entry.section !== row.page) {
                problems.push(`${row.id}: rendered in ${row.file}`);
            }
            return problems;
        });

        expect(mismatches).toEqual([]);
    });

    it('uses translation keys that exist in English', () => {
        const missing = SETTINGS_SEARCH_ENTRIES.flatMap((entry) =>
            [entry.labelKey, entry.descriptionKey].filter(
                (key): key is string => !!key && !translationExists(key)
            )
        );

        expect(missing).toEqual([]);
    });
});
