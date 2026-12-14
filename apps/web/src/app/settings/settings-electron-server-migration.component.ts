import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ElectronServerMigrationService, RuntimeCapabilitiesService } from '@iptvnator/services';

@Component({
    selector: 'app-settings-electron-server-migration',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule],
    template: `
        @if (isElectron) {
            <section class="settings-group" data-setting-id="electron-server-migration">
                <h2>Move local playlists to server</h2>
                <p>This keeps your local data until the copy succeeds.</p>
                <button mat-flat-button type="button" (click)="migrate()" [disabled]="busy()">
                    {{ busy() ? 'Migrating…' : 'Migrate playlists' }}
                </button>
                @if (result(); as value) { <p role="status">Migrated {{ value }} playlist(s).</p> }
                @if (error()) { <p role="alert">Migration failed. Your local data was not changed.</p> }
            </section>
        }
    `,
})
export class SettingsElectronServerMigrationComponent {
    private readonly migration = inject(ElectronServerMigrationService);
    readonly busy = signal(false);
    readonly isElectron = inject(RuntimeCapabilitiesService).isElectron;
    readonly result = signal<number | null>(null);
    readonly error = signal(false);

    async migrate(): Promise<void> {
        this.busy.set(true); this.error.set(false); this.result.set(null);
        try { this.result.set((await this.migration.migrateLocal()).migrated); }
        catch { this.error.set(true); }
        finally { this.busy.set(false); }
    }
}
