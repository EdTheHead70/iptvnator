import { InjectionToken, type Signal } from '@angular/core';
import type { Channel } from '@iptvnator/shared/interfaces';

export interface ChannelTitleScanner {
    readonly scanning: Signal<boolean>;
    scanChannel(channel: Channel): Promise<void>;
}

export const CHANNEL_TITLE_SCANNER = new InjectionToken<ChannelTitleScanner>(
    'CHANNEL_TITLE_SCANNER'
);
