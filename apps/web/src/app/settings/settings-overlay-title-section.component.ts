import {
    Component,
    input,
    output,
    ViewEncapsulation,
    ChangeDetectionStrategy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import type { OverlayTitleScanProgress } from '@iptvnator/shared/interfaces';

/**
 * Settings section for the on-screen title scan: the opt-in toggle, the
 * scan-now action with live progress, and the crop configurator entry
 * point. The heavy lifting (hidden capture window, OCR, EPG writes) runs
 * in the Electron main process; this section only sends commands and
 * shows state.
 */
@Component({
    selector: 'app-settings-overlay-title-section',
    imports: [
        FormsModule,
        MatButtonModule,
        MatCheckboxModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatSlideToggleModule,
        MatTooltipModule,
        TranslateModule,
    ],
    template: `
        <div class="overlay-title-section">
            <mat-slide-toggle
                [ngModel]="enabled()"
                (ngModelChange)="toggleScan.emit($event)"
            >
                {{
                    'SETTINGS.OVERLAY_TITLE.ENABLED_LABEL' | translate
                }}
            </mat-slide-toggle>
            <p class="hint">
                {{ 'SETTINGS.OVERLAY_TITLE.DESCRIPTION' | translate }}
            </p>

            <div class="actions">
                <button
                    mat-stroked-button
                    type="button"
                    [disabled]="scanning()"
                    (click)="scanNow.emit()"
                    matTooltip="{{
                        'SETTINGS.OVERLAY_TITLE.SCAN_NOW_TOOLTIP' | translate
                    }}"
                >
                    <mat-icon>travel_explore</mat-icon>
                    {{ 'SETTINGS.OVERLAY_TITLE.SCAN_NOW' | translate }}
                </button>
                @if (scanning()) {
                    <button
                        mat-stroked-button
                        type="button"
                        (click)="cancel.emit()"
                    >
                        <mat-icon>close</mat-icon>
                        {{ 'SETTINGS.OVERLAY_TITLE.CANCEL' | translate }}
                    </button>
                }
                @if (scanning()) {
                    <mat-spinner diameter="20" />
                }
            </div>

            @if (progress(); as progressValue) {
                <div class="status" data-testid="overlay-title-progress">
                    <span>
                        {{
                            'SETTINGS.OVERLAY_TITLE.PROGRESS'
                                | translate
                                    : {
                                          scanned: progressValue.scanned,
                                          total: progressValue.total,
                                          detected: progressValue.detected,
                                      }
                        }}
                    </span>
                    @if (progressValue.currentTitle) {
                        <span class="title">{{
                            progressValue.currentTitle
                        }}</span>
                    }
                </div>
            }

            @if (groups().length > 0) {
                <div class="groups" data-testid="overlay-title-groups">
                    <p class="groups-title">
                        {{ 'SETTINGS.OVERLAY_TITLE.GROUPS_TITLE' | translate }}
                    </p>
                    <p class="hint">
                        {{ 'SETTINGS.OVERLAY_TITLE.GROUPS_HINT' | translate }}
                    </p>
                    <div class="groups-list">
                        @for (group of groups(); track group) {
                            <mat-checkbox
                                [checked]="selectedGroups().has(group)"
                                (change)="toggleGroup.emit(group)"
                            >
                                {{ group }}
                            </mat-checkbox>
                        }
                    </div>
                </div>
            }

            <button
                mat-button
                type="button"
                class="configurator-toggle"
                (click)="configuratorOpenChange.emit(!configuratorOpen())"
            >
                <mat-icon>{{
                    configuratorOpen() ? 'expand_less' : 'tune'
                }}</mat-icon>
                {{ 'SETTINGS.OVERLAY_TITLE.CONFIGURATOR' | translate }}
            </button>
        </div>
    `,
    styles: [
        `
            app-settings-overlay-title-section .overlay-title-section {
                display: flex;
                flex-direction: column;
                gap: 8px;
                padding: 12px 0;
            }
            app-settings-overlay-title-section .hint {
                margin: 0;
                opacity: 0.7;
                font-size: 12px;
            }
            app-settings-overlay-title-section .actions {
                display: flex;
                align-items: center;
                gap: 8px;
                min-height: 32px;
            }
            app-settings-overlay-title-section .status {
                display: flex;
                flex-direction: column;
                font-size: 12px;
            }
            app-settings-overlay-title-section .status .title {
                font-weight: 600;
            }
            app-settings-overlay-title-section .configurator-toggle {
                align-self: flex-start;
            }
            app-settings-overlay-title-section .groups {
                display: flex;
                flex-direction: column;
                gap: 4px;
            }
            app-settings-overlay-title-section .groups-title {
                margin: 0;
                font-weight: 600;
            }
            app-settings-overlay-title-section .groups-list {
                display: flex;
                flex-direction: column;
                max-height: 200px;
                overflow-y: auto;
            }
        `,
    ],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsOverlayTitleSectionComponent {
    readonly enabled = input(false);
    readonly scanning = input(false);
    readonly progress = input<OverlayTitleScanProgress | null>(null);
    readonly configuratorOpen = input(false);
    readonly groups = input<string[]>([]);
    readonly selectedGroups = input<ReadonlySet<string>>(new Set());

    readonly toggleScan = output<boolean>();
    readonly scanNow = output<void>();
    readonly cancel = output<void>();
    readonly configuratorOpenChange = output<boolean>();
    readonly toggleGroup = output<string>();
}
