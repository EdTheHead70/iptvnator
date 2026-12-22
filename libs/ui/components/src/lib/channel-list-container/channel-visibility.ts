import { inject, Signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { SettingsStore } from '@iptvnator/services';
import type { ExternalPlayerHeaderFallback } from '@iptvnator/m3u-state';
import type { Channel } from '@iptvnator/shared/interfaces';
import { dialogSize } from '../dialog-shell/dialog-size';
import { ChannelVisibilityService } from './channel-visibility.service';
import { GroupStreamTestDialogComponent } from './groups-view/group-stream-test-dialog.component';

export function channelVisibility(
    playlistId: Signal<string | null>,
    headers: Signal<ExternalPlayerHeaderFallback | null>,
    selected: Signal<Channel | null>
) {
    const store = inject(ChannelVisibilityService);
    const dialog = inject(MatDialog);
    const settings = inject(SettingsStore);
    function test(groupName: string, channels: Channel[], retest = false) {
        dialog.open(GroupStreamTestDialogComponent, {
            ...dialogSize('lg'),
            data: {
                playlistId: playlistId(),
                groupName,
                channels,
                settings: settings.streamTesting?.(),
                maxStreams: settings.overlayTitleMaxStreams?.() ?? 1,
                playlistHeaders: headers(),
                retest,
            },
        });
    }
    return {
        test,
        retest: () => {
            const channel = selected();
            if (channel && store.hidden(playlistId(), channel))
                test(channel.name ?? '', [channel], true);
        },
        hide: () => store.hide(playlistId(), selected()),
        unhide: () => store.unhide(playlistId(), selected()),
        hidden: (channel: Channel | null) =>
            store.hidden(playlistId(), channel),
        visible: (channels: Channel[]) => store.visible(playlistId(), channels),
        count: (channels: Channel[]) => store.count(playlistId(), channels),
        showing: () => store.showing(playlistId()),
        toggle: () => store.toggle(playlistId()),
    };
}
