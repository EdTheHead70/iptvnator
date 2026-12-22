import {
    isSupportedTimeZoneName,
    isSuperSportsPak,
    selectedSportsPakProviders,
    SportsPakProvider,
} from '@iptvnator/shared/interfaces';
import { z } from 'zod';

const field = z.string().trim().min(1).max(128);
const key = field.regex(/^[a-zA-Z0-9_-]+$/);

export const scheduleProfile = z
    .strictObject({
        id: key,
        rows: field.optional(),
        timezone: field.refine(
            isSupportedTimeZoneName,
            'Use an IANA time zone'
        ),
        start: field,
        end: field.optional(),
        durationMinutes: z.number().int().min(1).max(1440).default(180),
        title: z.array(field).min(1).max(6),
        separator: z.string().max(30).default(' '),
        category: field.optional(),
        description: field.optional(),
        channels: z
            .array(
                z.strictObject({
                    id: key,
                    label: field,
                    field: field.optional(),
                })
            )
            .min(1)
            .max(16),
    })
    .refine(
        (p) => new Set(p.channels.map((c) => c.id)).size === p.channels.length,
        'Use unique channel group IDs'
    );

export type ScheduleProfile = z.output<typeof scheduleProfile> & {
    providers?: SportsPakProvider[];
};

export const superSportsPakProfile: ScheduleProfile = {
    id: 'ssp',
    rows: 'schedule',
    timezone: 'America/Toronto',
    start: 'sta_tim_et',
    durationMinutes: 180,
    title: ['awa', 'hom'],
    separator: ' at ',
    category: 'spo',
    channels: [
        {
            field: 'rog_gta_swo_hd_ch_nam',
            id: 'gta-hd',
            label: 'Super Sports Pak GTA/SWO HD',
        },
        {
            field: 'rog_gta_swo_sd_ch_nam',
            id: 'gta-sd',
            label: 'Super Sports Pak GTA/SWO SD',
        },
        {
            field: 'rog_ott_sdh_ch',
            id: 'ottawa',
            label: 'Super Sports Pak Ottawa',
        },
        {
            field: 'rog_atl_hd_ch',
            id: 'atlantic',
            label: 'Super Sports Pak Atlantic',
        },
    ],
};

export function sportsPakImportProfile(
    providers: SportsPakProvider[]
): ScheduleProfile {
    return {
        ...superSportsPakProfile,
        providers,
        channels: [
            {
                field: 'eas_hd_ch',
                id: 'eastlink',
                label: 'Super Sports Pak Eastlink',
            },
            {
                field: 'eas_sd_ch',
                id: 'eastlink',
                label: 'Super Sports Pak Eastlink',
            },
            {
                field: 'cog_hd_ch',
                id: 'cogeco',
                label: 'Super Sports Pak Cogeco',
            },
            {
                field: 'cog_sd_ch',
                id: 'cogeco',
                label: 'Super Sports Pak Cogeco',
            },
            {
                field: 'tel_hd_ch',
                id: 'telus',
                label: 'Super Sports Pak Telus',
            },
            ...superSportsPakProfile.channels,
        ],
    };
}

const marker = '#iptvnator-json-v1=';

export function scheduleReference(
    url: string,
    profile: ScheduleProfile
): string {
    const source = new URL(url);
    if (!['https:', 'http:'].includes(source.protocol) || source.hash)
        throw new Error('Use an HTTP or HTTPS address without a fragment');
    return url + marker + encodeURIComponent(JSON.stringify(profile));
}

// A source stays one settings entry, including on backup/restore. Never send
// the local field mapping to the provider or use it to choose another host.
export function resolveSchedule(url: string): {
    url: string;
    profile?: ScheduleProfile;
} {
    const source = new URL(url);
    if (source.hash.startsWith(marker)) {
        try {
            const json = decodeURIComponent(source.hash.slice(marker.length));
            return {
                url: url.split('#')[0],
                profile: scheduleProfile.parse(JSON.parse(json)),
            };
        } catch {
            throw new Error('Invalid JSON schedule mapping');
        }
    }
    if (isSuperSportsPak(url))
        return {
            url: url.split('#')[0],
            profile: sportsPakImportProfile(selectedSportsPakProviders(url)),
        };
    return { url };
}
