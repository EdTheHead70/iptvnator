/**
 * EPG Program interface - flat structure matching database storage
 */
export interface EpgProgram {
    start: string; // ISO string
    stop: string; // ISO string
    channel: string;
    title: string;
    /** Present for generated programmes whose stored clock is capture time. */
    sourceUrl?: string;
    desc: string | null;
    category: string | null;
    startTimestamp?: number | null;
    stopTimestamp?: number | null;
    date?: string;
    episodeNum?: string | null;
    iconUrl?: string | null;
    rating?: string | null;
}
