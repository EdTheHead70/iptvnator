import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule } from '@ngx-translate/core';
import { ElectronServerConnectionService, RuntimeCapabilitiesService } from '@iptvnator/services';

@Component({
    selector: 'app-settings-electron-server-card',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, TranslateModule],
    template: `
        @if (connection.state() !== 'disconnected' || isElectron) {
            <section class="settings-group" data-setting-id="electron-server">
                <h2>Electron server storage</h2>
                <p>Connect this desktop app to a verified IPTVnator server.</p>
                <mat-form-field appearance="outline">
                    <mat-label>Server URL</mat-label>
                    <input matInput [(ngModel)]="url" placeholder="https://server.example.test" />
                </mat-form-field>
                <button mat-flat-button type="button" (click)="connect()" [disabled]="checking()">
                    {{ checking() ? 'Checking…' : 'Test connection' }}
                </button>
                <span role="status">{{ connection.state() }}</span>
            </section>
        }
    `,
})
export class SettingsElectronServerCardComponent {
    readonly connection = inject(ElectronServerConnectionService);
    readonly isElectron = inject(RuntimeCapabilitiesService).isElectron;
    readonly checking = signal(false);
    url = '';

    async connect(): Promise<void> {
        this.checking.set(true);
        this.connection.configure({ enabled: true, baseUrl: this.url });
        try { await this.connection.connect(); } finally { this.checking.set(false); }
    }
}
