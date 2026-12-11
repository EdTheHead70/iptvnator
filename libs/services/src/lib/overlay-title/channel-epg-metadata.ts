/** Per-channel EPG side-car entry, as produced by the guide's effects. */
export interface ChannelEpgMetadata {
    epgProgram: import('@iptvnator/shared/interfaces').EpgProgram | null | undefined;
    progressPercentage: number;
}
