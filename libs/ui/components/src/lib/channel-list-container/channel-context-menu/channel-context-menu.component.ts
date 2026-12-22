import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { CHANNEL_TITLE_SCANNER, SettingsStore, StreamProbeService } from '@iptvnator/services';
import { resolveChannelEpgLookupKey, type Channel } from '@iptvnator/shared/interfaces';

/** The pointer position a context menu opens at. */
export type ChannelContextMenuPoint = Pick<MouseEvent, 'clientX' | 'clientY'>;

/**
 * The right-click menu of a channel row, shared by every channel list (M3U
 * views, Xtream and Stalker live lists, unified favorites and recents).
 *
 * The host keeps the channel the menu was opened for and its own handlers;
 * this component owns the anchor, the menu and its rows, which always come
 * in one order: Map EPG, Show details, View in a playlist, and Remove from
 * history as a destructive row after a divider.
 */
@Component({
    selector: 'app-channel-context-menu',
    imports: [MatDividerModule, MatIconModule, MatMenuModule, TranslatePipe],
    templateUrl: './channel-context-menu.component.html',
    styleUrl: './channel-context-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelContextMenuComponent {
    readonly canHide = input(false);
    readonly channelHidden = input(false);
    readonly hide = output<void>();
    readonly unhide = output<void>();
    readonly retest = output<void>();
    readonly showMapEpg = input(false);
    readonly showDetails = input(false);
    /**
     * The playlist to offer "View in …" for; no row while null. An empty
     * name (a playlist saved without one) still shows the row.
     */
    readonly openInPlaylistName = input<string | null>(null);
    readonly showRemoveFromHistory = input(false);
    readonly showCaptureTitle = input(false);
    readonly captureTitleChannel = input<Channel | null>(null);

    readonly mapEpg = output<void>();
    readonly details = output<void>();
    readonly openInPlaylist = output<void>();
    readonly removeFromHistory = output<void>();
    protected readonly probe = inject(StreamProbeService);
    protected readonly scanner = inject(CHANNEL_TITLE_SCANNER, { optional: true });
    protected readonly scanTarget = computed(() => {
        const channel = this.captureTitleChannel();
        return this.scanner && window.electron?.scanOverlayTitles && channel?.url?.trim()
            && resolveChannelEpgLookupKey(channel) && !/^(true|1)$/i.test(channel.radio)
            ? channel : null;
    });

    protected readonly position = signal({ x: '0px', y: '0px' });
    private readonly settings = inject(SettingsStore);
    protected readonly captureTitleActive = computed(() => {
        const url = this.captureTitleChannel()?.url?.trim();
        return !!url && (this.settings.overlayTitleCaptureTargets?.() ?? []).includes(url);
    });
    protected readonly hasLeadingRows = computed(
        () =>
            this.showMapEpg() ||
            this.showDetails() ||
            this.showCaptureTitle() ||
            this.openInPlaylistName() !== null
    );

    private readonly trigger = viewChild.required(MatMenuTrigger);

    /** Opens the menu at the pointer, replacing a menu that is still open. */
    open(point: ChannelContextMenuPoint): void {
        this.position.set({
            x: `${point.clientX}px`,
            y: `${point.clientY}px`,
        });
        const trigger = this.trigger();
        if (trigger.menuOpen) {
            trigger.closeMenu();
        }
        // The anchor moves with the position signal; open after it renders.
        queueMicrotask(() => this.trigger().openMenu());
    }

    close(): void {
        this.trigger().closeMenu();
    }

    toggleCaptureTitle(): void {
        const url = this.captureTitleChannel()?.url?.trim();
        if (!url) return;
        const targets = this.settings.overlayTitleCaptureTargets?.() ?? [];
        const next = targets.includes(url)
            ? targets.filter((target) => target !== url)
            : [...targets, url];
        void this.settings.loadSettings().then(() =>
            this.settings.updateSettings({ overlayTitleCaptureTargets: next })
        );
        this.close();
    }
}
