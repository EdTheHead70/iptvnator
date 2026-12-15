import {
    Component,
    DestroyRef,
    inject,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelListContainerComponent } from '@iptvnator/ui/components';

@Component({
    selector: 'app-sidebar',
    templateUrl: './sidebar.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ChannelListContainerComponent],
})
export class SidebarComponent {
    readonly channels = input<Channel[]>([]);
    readonly channelsLoading = input(false);
    readonly activeView = input<string>('all');
    readonly sidebarWidth = input<number | null>(null);
    readonly sidebarWidthRequested = output<number>();
    readonly sidebarWidthRequestEnded = output<number>();
    readonly sidebarToggleRequested = output<void>();
    /** Groups view only: the group whose channels are currently listed. */
    readonly selectedGroupChange = output<string | null>();
    readonly captureTitleRequested = output<void>();
    readonly titleScanProgress = signal<{ operationId?: string; status?: string; detected?: number } | null>(null);

    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly settingsStore = inject(SettingsStore);
    private readonly destroyRef = inject(DestroyRef);

    readonly activePlaylist = this.playlistContext.activePlaylist;

    constructor() {
        const unsubscribe = window.electron?.onOverlayTitleScanProgress?.((progress) => {
            if (progress && typeof progress === 'object') {
                const value = progress as { operationId?: string; status?: string; detected?: number };
                this.titleScanProgress.set(value);
                if (value.status === 'complete' || value.status === 'cancelled' || value.status === 'error') {
                    window.setTimeout(() => this.titleScanProgress.set(null), 2500);
                }
            }
        });
        this.destroyRef.onDestroy(() => unsubscribe?.());
    }

    onSidebarWidthRequested(width: number): void {
        this.sidebarWidthRequested.emit(width);
    }

    onSidebarWidthRequestEnded(width: number): void {
        this.sidebarWidthRequestEnded.emit(width);
    }

    onCaptureTitle(channel: Channel): void {
        const streamUrl = channel.url?.trim();
        if (!streamUrl) return;
        const enabled = this.settingsStore.overlayTitleCaptureTargets?.() ?? [];
        if (!enabled.includes(streamUrl)) {
            void this.settingsStore.loadSettings().then(() =>
                this.settingsStore.updateSettings({
                    overlayTitleCaptureTargets: [
                        ...(this.settingsStore.overlayTitleCaptureTargets?.() ?? []),
                        streamUrl,
                    ],
                })
            );
        }
        void window.electron?.scanOverlayTitles?.({
            channels: [{
                channelKey: channel.tvg?.id || channel.tvg?.name || channel.name || streamUrl,
                displayName: channel.name ?? streamUrl,
                streamUrl,
            }],
        });
        this.captureTitleRequested.emit();
    }

    cancelTitleScan(): void {
        void window.electron?.cancelOverlayTitleScan?.(this.titleScanProgress()?.operationId);
    }
}
