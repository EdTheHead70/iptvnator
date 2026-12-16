import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { SettingsCaptureRegionComponent } from './settings-capture-region.component';

@Component({
    selector: 'app-settings-capture-section',
    imports: [JsonPipe, MatSlideToggleModule, ReactiveFormsModule, SettingsCaptureRegionComponent],
    styles: [`
        .capture-preview-actions { display:flex; gap:8px; margin:8px 0; }
        .capture-preview-frame { position:relative; width:min(640px,100%); background:#111; }
        .capture-preview-frame img { display:block; width:100%; }
        .capture-preview-box { position:absolute; border:3px solid #39e75f; background:rgb(57 231 95 / 14%); pointer-events:none; }
        .capture-scan-log { max-height: 220px; overflow:auto; margin:12px 0 0; padding:10px; background:#111; color:#d5d9e3; font:12px/1.5 monospace; white-space:pre-wrap; }
    `],
    template: `
        <section class="settings-group" id="capture" [formGroup]="form()">
            <header class="settings-group__header">
                <h2>On-screen title capture</h2>
                <p>Configure OCR title detection and synthetic EPG entries.</p>
            </header>
            <section class="settings-section">
                <div class="settings-card">
                    <button type="button" (click)="showDebug.set(!showDebug())">{{ showDebug() ? 'Hide debug view' : 'Show debug view' }}</button>
                    @if (showDebug()) {
                        <pre class="capture-debug">channel={{ selectedChannelUrl() || 'none' }}
profile={{ profileForm.value | json }}
preview={{ previewUrl() ? 'available' : 'none' }}</pre>
                    }
                    <div class="setting-item">
                        <div class="setting-item__meta">
                            <h4>Enable title scanning</h4>
                            <p>Allow selected channels to be read by OCR.</p>
                        </div>
                        <div class="setting-item__control setting-item__toggle">
                            <mat-slide-toggle formControlName="overlayTitleScanEnabled" />
                        </div>
                    </div>
                    <div class="setting-item">
                        <div class="setting-item__meta"><h4>Automatic scan schedule</h4><p>Scan enabled channels after startup and at this interval.</p></div>
                        <div><label>Run on startup <input type="checkbox" formControlName="overlayTitleScanOnStartup" /></label><label>Every <input type="number" min="5" max="1440" formControlName="overlayTitleScanIntervalMinutes" /> minutes</label><label>Keep EPG for <input type="number" min="1" max="24" formControlName="overlayTitleEpgHours" /> hours</label></div>
                    </div>
                    <div formGroupName="overlayTitleProfile">
                    <label>Channel
                        <select [value]="selectedChannelUrl() ?? ''" (change)="channelSelected.emit($any($event.target).value)">
                            <option value="">Select a channel</option>
                            @for (channel of channels(); track channel.url) { <option [value]="channel.url">{{ channel.name || channel.url }}</option> }
                        </select>
                    </label>
                    <p>Green: title · Drag the box to move it, or use its corner handle to resize it.</p>
                    <app-settings-capture-region [profiles]="regionForms()" [showChannelSelector]="false" [previewUrl]="previewUrl()" (grab)="grab.emit()" (testRead)="testRead.emit()" />
                    @for (region of regionNames; track region.key) {
                        <div class="setting-item" [formGroup]="regionForm(region.key)">
                            <div class="setting-item__meta"><h4>{{ region.label }} OCR</h4><p>Configure confidence and retries for this region.</p></div>
                            <div><label>Confidence <input type="number" min="0" max="100" formControlName="minConfidence" /></label><label>Retries <input type="number" min="0" max="5" formControlName="retryCount" /></label></div>
                        </div>
                    }
                    <div class="capture-preview-actions">
                        <button type="button" (click)="grab.emit()">Grab frame</button>
                        <button type="button" [disabled]="reading() || !previewUrl()" (click)="testRead.emit()">{{ reading() ? 'Reading…' : 'Test read' }}</button>
                        <button type="button" [disabled]="scanning()" (click)="scanNow.emit()">{{ scanning() ? 'Scanning…' : 'Scan now' }}</button>
                    </div>
                    @if (scanning()) { <p role="status">Scan in progress… EPG entries will be updated when it completes.</p> }
                    @if (scanLog().length > 0) {
                        <div class="setting-item"><div class="setting-item__meta"><h4>Scan log</h4><p>Results from the most recent Scan now run.</p></div></div>
                        <pre class="capture-scan-log" role="log" aria-live="polite">{{ scanLog().join('\n') }}</pre>
                    }
                    <div class="setting-item">
                        <div class="setting-item__meta">
                            <h4>OCR confidence threshold</h4>
                            <p>Ignore reads below this confidence percentage.</p>
                        </div>
                        <input type="number" min="0" max="100" formControlName="minConfidence" />
                    </div>
                    <div class="setting-item">
                        <div class="setting-item__meta">
                            <h4>Retries for blank reads</h4>
                            <p>Retry when brightness or background prevents a read.</p>
                        </div>
                        <input type="number" min="0" max="5" formControlName="retryCount" />
                    </div>
                    </div>
                    <p>Use a channel’s context menu to start a scan. Results are written as repeated hourly EPG entries.</p>
                </div>
            </section>
        </section>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsCaptureSectionComponent {
    readonly form = input.required<FormGroup>();
    readonly previewUrl = input<string | null>(null);
    readonly channels = input<readonly { name?: string; url?: string }[]>([]);
    readonly selectedChannelUrl = input<string | null>(null);
    readonly channelSelected = output<string>();
    readonly showDebug = signal(false);
    readonly grab = output<void>();
    readonly testRead = output<void>();
    readonly scanNow = output<void>();
    readonly scanning = input(false);
    readonly scanLog = input<readonly string[]>([]);
    readonly reading = input(false);

    get profileForm(): FormGroup {
        return this.form().get('overlayTitleProfile') as FormGroup;
    }

    readonly regionNames = [
        { key: 'title', label: 'Title / movie name' },
    ] as const;

    regionForm(key: (typeof this.regionNames)[number]['key']): FormGroup {
        return this.profileForm.get(`regions.${key}`) as FormGroup;
    }

    regionForms(): FormGroup[] { return this.regionNames.map(({ key }) => this.regionForm(key)); }
}
