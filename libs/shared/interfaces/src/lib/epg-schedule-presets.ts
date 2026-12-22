export const SUPER_SPORTS_PAK = {
    name: 'Super Sports Pak',
    url: 'https://output.webupdates.tv/api/ssp?f=schedule&provider=rogers',
} as const;

export const sportsPakProviders = [
    'Eastlink',
    'Cogeco',
    'Telus',
    'Rogers',
] as const;
export type SportsPakProvider = (typeof sportsPakProviders)[number];
const defaults = sportsPakProviders.filter((p) => p !== 'Rogers');
const marker = '#ssp-providers=';

export function selectedSportsPakProviders(url: string): SportsPakProvider[] {
    const hash = new URL(url).hash;
    if (!hash) return [...defaults];
    if (!hash.startsWith(marker)) return [];
    const names = hash.slice(marker.length).split(',');
    return sportsPakProviders.filter((p) => names.includes(p));
}

export function sportsPakUrl(providers: SportsPakProvider[]): string {
    const selected = sportsPakProviders.filter((p) => providers.includes(p));
    if (!selected.length) throw new Error('Select at least one provider');
    return (
        SUPER_SPORTS_PAK.url +
        (selected.join() === defaults.join() ? '' : marker + selected.join())
    );
}

export function isSuperSportsPak(value: unknown): boolean {
    if (typeof value !== 'string' || !value.trim().startsWith('https://'))
        return false;
    try {
        const source = new URL(value);
        return (
            source.origin === 'https://output.webupdates.tv' &&
            source.pathname === '/api/ssp' &&
            source.searchParams.get('f') === 'schedule' &&
            source.searchParams.get('provider') === 'rogers' &&
            selectedSportsPakProviders(source.href).length > 0
        );
    } catch {
        return false;
    }
}
