import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatListModule } from '@angular/material/list';
import { TranslatePipe } from '@ngx-translate/core';
import { StreamTestResultStoreService } from '@iptvnator/services';
import { DialogFooterDirective } from '../../../../../dialog/src/lib/dialog-shell/dialog-shell.directives';
import { DialogShellComponent } from '../../../../../dialog/src/lib/dialog-shell/dialog-shell.component';

export interface HiddenChannelsDialogEntry {
    readonly url: string;
    readonly name: string;
}

export interface HiddenChannelsDialogData {
    readonly playlistId: string | null;
    readonly channels: readonly HiddenChannelsDialogEntry[];
}

/**
 * Lists the playlist's hidden channels with per-channel restore and a
 * restore-all action. Restores go through the stream-test store directly:
 * the list shrinks reactively as entries are restored.
 */
@Component({
    selector: 'app-hidden-channels-dialog',
    imports: [
        DialogShellComponent,
        DialogFooterDirective,
        MatDialogModule,
        MatButtonModule,
        MatIconModule,
        MatListModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './hidden-channels-dialog.component.html',
    styleUrl: './hidden-channels-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HiddenChannelsDialogComponent {
    readonly data = inject<HiddenChannelsDialogData>(MAT_DIALOG_DATA);
    private readonly ref =
        inject(MatDialogRef<HiddenChannelsDialogComponent>);
    private readonly store = inject(StreamTestResultStoreService);

    restore(url: string): void {
        void this.restoreAndMaybeClose([url]);
    }

    close(): void {
        this.ref.close();
    }

    restoreAll(): void {
        void this.restoreAndMaybeClose(this.data.channels.map((c) => c.url));
    }

    private async restoreAndMaybeClose(urls: readonly string[]): Promise<void> {
        if (!this.data.playlistId) {
            this.ref.close();
            return;
        }
        const store = this.store;
        await store.unhideChannels(this.data.playlistId, urls);
        if (this.data.channels.length <= urls.length) {
            this.ref.close();
        }
    }}
