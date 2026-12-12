import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    effect,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';
import type { OverlayTitleProfile } from '@iptvnator/playback/overlay-title';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';

interface CropBox {
    /** Left edge, as a fraction of the preview width. */
    xFrac: number;
    /** Top edge, as a fraction of the preview height. */
    yFrac: number;
    /** Width, as a fraction of the preview width. */
    wFrac: number;
    /** Height, as a fraction of the preview height. */
    hFrac: number;
}

/**
 * Shows a captured frame with the crop rectangle drawn over it. Dragging
 * moves the rectangle, dragging the bottom-right handle resizes it. "Test
 * read" asks the main process to read the title from a fresh frame using
 * the current rectangle, and shows the result.
 */
@Component({
    selector: 'app-overlay-title-configurator',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        TranslateModule,
    ],
    template: `
        <div class="configurator">
            @if (channel(); as selectedChannel) {
                <p class="preview-channel" data-test-id="title-preview-channel">{{ selectedChannel.displayName }}</p>
            }
            <div #frameWrap class="frame-wrap">
                @if (previewUrl(); as url) {
                    <img class="frame" [src]="url" alt="" draggable="false" />
                    <div
                        class="crop-box"
                        [style.left.%]="box().xFrac * 100"
                        [style.top.%]="box().yFrac * 100"
                        [style.width.%]="box().wFrac * 100"
                        [style.height.%]="box().hFrac * 100"
                        (pointerdown)="onBoxPointerDown($event, MOVE)"
                        (pointermove)="onPointerMove($event)"
                        (pointerup)="onPointerUp($event)"
                    >
                        <span
                            class="handle"
                            (pointerdown)="
                                onBoxPointerDown($event, RESIZE)
                            "
                        ></span>
                    </div>
                } @else {
                    <p class="empty">
                        {{ 'SETTINGS.OVERLAY_TITLE.NO_PREVIEW' | translate }}
                    </p>
                }
                @if (loadingPreview()) {
                    <mat-spinner diameter="24" class="spinner" />
                }
            </div>

            <div class="actions">
                <button
                    mat-stroked-button
                    type="button"
                    [disabled]="loadingPreview() || reading() || !channel()"
                    (click)="grab.emit()"
                >
                    <mat-icon>image</mat-icon>
                    {{ 'SETTINGS.OVERLAY_TITLE.GRAB' | translate }}
                </button>
                <button
                    mat-stroked-button
                    type="button"
                    [disabled]="loadingPreview() || reading() || !channel()"
                    (click)="testRead.emit(currentProfile())"
                >
                    <mat-icon>visibility</mat-icon>
                    {{ 'SETTINGS.OVERLAY_TITLE.TEST_READ' | translate }}
                </button>
                <button
                    mat-stroked-button
                    type="button"
                    (click)="save.emit(currentProfile())"
                >
                    <mat-icon>save</mat-icon>
                    {{ 'SETTINGS.OVERLAY_TITLE.SAVE' | translate }}
                </button>
            </div>

            @if (captureFailed()) {
                <p role="alert" data-test-id="title-capture-error">{{ 'SETTINGS.OVERLAY_TITLE.CAPTURE_FAILED' | translate }}</p>
            }
            @if (reading()) {
                <p role="status" aria-live="polite" data-test-id="title-read-progress">
                    {{ 'SETTINGS.OVERLAY_TITLE.READ_RUNNING' | translate }}
                </p>
            }
            @if (readFailed()) {
                <p role="alert" data-test-id="title-read-error">
                    {{ 'SETTINGS.OVERLAY_TITLE.READ_FAILED' | translate }}
                </p>
            }
            @if (readResult() !== null) {
                <p class="read-result" role="status" aria-live="polite" data-test-id="title-read-result">
                    @if (readResult()) {
                        {{ 'SETTINGS.OVERLAY_TITLE.READ_SUCCESS' | translate }}:
                    }
                    {{ readResult() || ('SETTINGS.OVERLAY_TITLE.READ_EMPTY' | translate) }}
                </p>
            }
        </div>
    `,
    styles: [
        `
            .configurator {
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .frame-wrap {
                position: relative;
                display: inline-block;
                max-width: 480px;
                line-height: 0;
            }
            .frame {
                width: 100%;
                user-select: none;
                -webkit-user-drag: none;
            }
            .crop-box {
                position: absolute;
                border: 2px solid var(--primary-color, #3f51b5);
                background: rgba(63, 81, 181, 0.12);
                cursor: move;
                touch-action: none;
            }
            .crop-box .handle {
                position: absolute;
                right: -6px;
                bottom: -6px;
                width: 12px;
                height: 12px;
                border-radius: 50%;
                background: var(--primary-color, #3f51b5);
                cursor: nwse-resize;
            }
            .empty {
                line-height: 1.4;
                opacity: 0.7;
            }
            .actions {
                display: flex;
                gap: 8px;
                flex-wrap: wrap;
            }
            .read-result {
                margin: 0;
                font-weight: 600;
            }
            .spinner {
                position: absolute;
                top: 8px;
                left: 8px;
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OverlayTitleConfiguratorComponent {
    /** Drag modes; instance fields so the template can name them. */
    readonly MOVE = 'move' as const;
    readonly RESIZE = 'resize' as const;

    readonly channel = input<OverlayTitleScanChannel | null>(null);
    readonly previewUrl = input<string | null>(null);
    readonly loadingPreview = input(false);
    readonly reading = input(false);
    readonly readFailed = input(false);
    readonly captureFailed = input(false);
    readonly profile = input<OverlayTitleProfile | null>(null);
    readonly readResult = input<string | null>(null);

    readonly grab = output<void>();
    readonly testRead = output<OverlayTitleProfile>();
    readonly save = output<OverlayTitleProfile>();

    readonly box = signal<CropBox>({
        xFrac: 0,
        yFrac: 0.08,
        wFrac: 0.175,
        hFrac: 0.2,
    });

    /** Crop + pipeline parameters derived from the current box. */
    readonly currentProfile = computed<OverlayTitleProfile>(() => ({
        id: 'custom',
        crop: this.box(),
        scale: 3,
        binarize: { window: 31, delta: 12 },
        filters: { minHeightRatio: 0.5, minConfidence: 60 },
        stability: { grabs: 3, grabDelayMs: 2000, minAgree: 2 },
    }));

    constructor() {
        // Hydrate the rectangle from the persisted profile before the user
        // touches anything: otherwise every open starts from the defaults
        // and a save would silently overwrite a custom crop.
        effect(() => {
            const profile = this.profile();
            if (profile && !this.hydratedFromProfile) {
                this.hydratedFromProfile = true;
                this.box.set({ ...profile.crop });
            }
        });
    }

    private readonly frameWrap =
        viewChild.required<ElementRef<HTMLDivElement>>('frameWrap');
    private dragMode: 'move' | 'resize' | null = null;
    private dragStart = { x: 0, y: 0, box: null as CropBox | null };
    private hydratedFromProfile = false;

    onBoxPointerDown(
        event: PointerEvent,
        mode: 'move' | 'resize'
    ): void {
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        this.dragMode = mode;
        this.dragStart = {
            x: event.clientX,
            y: event.clientY,
            box: { ...this.box() },
        };
    }

    onPointerMove(event: PointerEvent): void {
        if (!this.dragMode || !this.dragStart.box) {
            return;
        }
        const rect = this.frameWrap().nativeElement.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
            return;
        }
        const dx = (event.clientX - this.dragStart.x) / rect.width;
        const dy = (event.clientY - this.dragStart.y) / rect.height;
        const start = this.dragStart.box;

        if (this.dragMode === this.MOVE) {
            this.box.set({
                ...start,
                xFrac: clamp(start.xFrac + dx, 0, 1 - start.wFrac),
                yFrac: clamp(start.yFrac + dy, 0, 1 - start.hFrac),
            });
        } else {
            this.box.set({
                ...start,
                wFrac: clamp(start.wFrac + dx, 0.02, 1 - start.xFrac),
                hFrac: clamp(start.hFrac + dy, 0.02, 1 - start.yFrac),
            });
        }
    }

    onPointerUp(event: PointerEvent): void {
        if (this.dragMode) {
            (event.currentTarget as HTMLElement).releasePointerCapture(
                event.pointerId
            );
            this.dragMode = null;
        }
    }
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}
