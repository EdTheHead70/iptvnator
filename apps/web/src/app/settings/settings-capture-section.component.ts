import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

@Component({
    selector: 'app-settings-capture-section',
    imports: [MatSlideToggleModule, ReactiveFormsModule],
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
                    <p>Use a channel’s context menu to start a scan. Results are written as repeated hourly EPG entries.</p>
                </div>
            </section>
        </section>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsCaptureSectionComponent {
    readonly form = input.required<FormGroup>();
}
