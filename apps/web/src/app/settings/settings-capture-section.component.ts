import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { SettingsCaptureRegionComponent } from './settings-capture-region.component';

@Component({
    selector: 'app-settings-capture-section',
    imports: [MatSlideToggleModule, ReactiveFormsModule, SettingsCaptureRegionComponent],
    styles: [`
        .capture-preview-actions { display:flex; gap:8px; margin:8px 0; }
        .capture-preview-frame { position:relative; width:min(640px,100%); background:#111; }
        .capture-preview-frame img { display:block; width:100%; }
        .capture-preview-box { position:absolute; border:3px solid #39e75f; background:rgb(57 231 95 / 14%); pointer-events:none; }
    `],
    template: `
        <section class="settings-group" id="capture" [formGroup]="form()">
            <header class="settings-group__header">
                <h2>On-screen title capture</h2>
                <p>Configure OCR title detection and synthetic EPG entries.</p>
            </header>
            <section class="settings-section">
                <div class="settings-card">
                    <div class="setting-item">
                        <div class="setting-item__meta">
                            <h4>Enable title scanning</h4>
                            <p>Allow selected channels to be read by OCR.</p>
                        </div>
                        <div class="setting-item__control setting-item__toggle">
                            <mat-slide-toggle formControlName="overlayTitleScanEnabled" />
                        </div>
                    </div>
                    <div formGroupName="overlayTitleProfile">
                    <label>Channel
                        <select [value]="selectedChannelUrl() ?? ''" (change)="channelSelected.emit($any($event.target).value)">
                            <option value="">Select a channel</option>
                            @for (channel of channels(); track channel.url) { <option [value]="channel.url">{{ channel.name || channel.url }}</option> }
                        </select>
                    </label>
                    @for (region of regionNames; track region.key) {
                        <h4>{{ region.label }}</h4>
                        <app-settings-capture-region [profile]="regionForm(region.key)" [showChannelSelector]="false" [previewUrl]="previewUrl()" (grab)="grab.emit()" (testRead)="testRead.emit()" />
                    }
                    <div class="capture-preview-actions">
                        <button type="button" (click)="grab.emit()">Grab frame</button>
                        <button type="button" (click)="testRead.emit()">Test read</button>
                    </div>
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
                    <div formGroupName="crop">
                        <p>Capture region (fractions of the video frame)</p>
                        <label>X <input type="range" min="0" max="1" step="0.01" formControlName="xFrac" /></label>
                        <label>Y <input type="range" min="0" max="1" step="0.01" formControlName="yFrac" /></label>
                        <label>Width <input type="range" min="0.02" max="1" step="0.01" formControlName="wFrac" /></label>
                        <label>Height <input type="range" min="0.02" max="1" step="0.01" formControlName="hFrac" /></label>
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
    readonly grab = output<void>();
    readonly testRead = output<void>();

    get profileForm(): FormGroup {
        return this.form().get('overlayTitleProfile') as FormGroup;
    }

    readonly regionNames = [
        { key: 'title', label: 'Title / movie name' },
        { key: 'date', label: 'Subtitle date' },
        { key: 'seasonEpisode', label: 'Season / episode' },
    ] as const;

    regionForm(key: (typeof this.regionNames)[number]['key']): FormGroup {
        return this.profileForm.get(`regions.${key}`) as FormGroup;
    }
}
