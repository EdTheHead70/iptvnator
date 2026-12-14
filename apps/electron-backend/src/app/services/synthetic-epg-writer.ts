import type { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    createSyntheticHourlyPrograms,
    type SyntheticTitleEntry,
} from './synthetic-epg-programs';

export type SyntheticEpgPersist = (
    sourceUrl: string,
    programs: readonly EpgProgram[],
) => Promise<void>;

export class SyntheticEpgWriter {
    constructor(
        private readonly persist: SyntheticEpgPersist,
        private readonly sourceUrl = 'synthetic://on-screen-titles',
    ) {}

    async writeTitle(
        entry: SyntheticTitleEntry,
        now = new Date(),
        hours = 24,
    ): Promise<readonly EpgProgram[]> {
        const programs = createSyntheticHourlyPrograms(entry, now, hours);
        await this.persist(this.sourceUrl, programs);
        return programs;
    }
}
