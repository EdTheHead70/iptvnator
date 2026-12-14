import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    Injector,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    type Channel,
    type TitleCaptureTarget,
    type TitleCaptureMenuChannel,
} from '@iptvnator/shared/interfaces';
import { getM3uContentType } from '@iptvnator/shared/m3u-utils';
import { TitleCaptureListService } from '@iptvnator/services/title-capture-list';

export type FavoriteFolderMenuAction = 'add' | 'remove' | 'move';

/** The pointer position a context menu opens at. */
export type ChannelContextMenuPoint = Pick<MouseEvent, 'clientX' | 'clientY'>;

/**
 * The right-click menu of a channel row, shared by every channel list (M3U
 * views, Xtream and Stalker live lists, unified favorites and recents).
 *
 * The host keeps the channel the menu was opened for and its own handlers;
 * this component owns the anchor, the menu and its rows, which always come
 * in one order: Title captures, Map EPG, Show details, View in a playlist, and Remove from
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
    readonly captureSource = input<'m3u' | 'xtream' | 'stalker'>('m3u');
    readonly capturePlaylistId = input<string | null>(null);
    readonly captureChannel = input<TitleCaptureMenuChannel | null>(null);
    private readonly injector = inject(Injector);
    readonly captureTarget = signal<TitleCaptureTarget | null>(null);
    readonly saving = signal(false);
    readonly failed = signal(false);
    readonly captureMember = computed(() => {
        const target = this.captureTarget();
        return (
            !!target &&
            this.injector.get(TitleCaptureListService).contains(target)
        );
    });

    constructor() {
        effect((onCleanup) => {
            const channel = this.captureChannel();
            const playlistId = this.capturePlaylistId();
            const provider = this.captureSource();
            this.captureTarget.set(null);
            let current = true;
            onCleanup(() => {
                current = false;
            });
            if (
                !channel ||
                !playlistId ||
                channel.radio === 'true' ||
                typeof window.electron?.scanOverlayTitles !== 'function'
            )
                return;
            const name = channel.o_name || channel.title || channel.name || '';
            if (provider === 'm3u') {
                if (
                    !channel.url ||
                    getM3uContentType(channel as Channel) !== 'live'
                )
                    return;
                void m3uFavoriteReference(channel.url)
                    .then((reference) => {
                        if (current)
                            this.captureTarget.set({
                                playlistId,
                                name,
                                reference,
                            });
                    })
                    .catch(() => this.failed.set(true));
            } else {
                const id =
                    provider === 'xtream' ? channel.xtream_id : channel.id;
                if (
                    provider === 'xtream' &&
                    (!Number.isSafeInteger(Number(id)) || Number(id) <= 0)
                )
                    return;
                if (id !== undefined && id !== null && String(id))
                    this.captureTarget.set({
                        playlistId,
                        name,
                        reference: { provider, kind: 'live', id: String(id) },
                    });
            }
        });
    }

    async toggleCapture(target: TitleCaptureTarget): Promise<void> {
        this.saving.set(true);
        this.failed.set(false);
        try {
            const list = this.injector.get(TitleCaptureListService);
            await list.setSelected(target, !list.contains(target));
        } catch {
            this.failed.set(true);
        } finally {
            this.saving.set(false);
        }
    }

    readonly showMapEpg = input(false);
    readonly showDetails = input(false);
    /**
     * The playlist to offer "View in …" for; no row while null. An empty
     * name (a playlist saved without one) still shows the row.
     */
    readonly openInPlaylistName = input<string | null>(null);
    readonly showRemoveFromHistory = input(false);
    /** Exactly one of the two rows shows, or neither. */
    readonly showHideChannel = input(false);
    readonly showUnhideChannel = input(false);

    readonly mapEpg = output<void>();
    readonly details = output<void>();
    readonly openInPlaylist = output<void>();
    readonly removeFromHistory = output<void>();
    readonly hideChannel = output<void>();
    readonly unhideChannel = output<void>();

    protected readonly position = signal({ x: '0px', y: '0px' });
    protected readonly hasLeadingRows = computed(
        () =>
            !!this.captureTarget() ||
            this.showMapEpg() ||
            this.showDetails() ||
            this.openInPlaylistName() !== null ||
            this.showHideChannel() ||
            this.showUnhideChannel()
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
}
