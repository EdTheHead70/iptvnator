import { ChangeDetectionStrategy, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';

@Component({
    selector: 'app-settings-capture-region',
    imports: [MatButtonModule, ReactiveFormsModule],
    template: `
        <div class="capture-region" [formGroup]="profile()">
            @if (showChannelSelector()) { <label>Channel
                <select [value]="selectedChannelUrl() ?? ''" (change)="channelSelected.emit($any($event.target).value)">
                    <option value="">Select a channel</option>
                    @for (channel of channels(); track channel.url) { <option [value]="channel.url">{{ channel.name || channel.url }}</option> }
                </select>
            </label> }
            <div #viewport class="capture-region__viewport">
                @if (previewUrl()) {
                    <img [src]="previewUrl()" alt="Captured video frame" draggable="false" />
                    <div class="capture-region__box" [style.left.%]="crop().get('xFrac')?.value * 100" [style.top.%]="crop().get('yFrac')?.value * 100" [style.width.%]="crop().get('wFrac')?.value * 100" [style.height.%]="crop().get('hFrac')?.value * 100" (pointerdown)="startDrag($event)"></div>
                } @else {
                    <p>No captured frame yet. Select a channel and grab a frame.</p>
                }
            </div>
        </div>
    `,
    styles: [`
        .capture-region { display: flex; flex-direction: column; gap: 8px; }
        .capture-region__viewport { position: relative; width: min(640px, 100%); min-height: 180px; display: grid; place-items: center; background: #111; overflow: hidden; }
        .capture-region__viewport img { display: block; width: 100%; user-select: none; }
        .capture-region__box { position: absolute; border: 3px solid #39e75f; background: rgb(57 231 95 / 14%); cursor: move; touch-action: none; }
        .capture-region__viewport p { color: #ddd; padding: 24px; }
    `],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsCaptureRegionComponent {
    readonly profile = input.required<FormGroup>();
    readonly previewUrl = input<string | null>(null);
    readonly channels = input<readonly { name?: string; url?: string }[]>([]);
    readonly selectedChannelUrl = input<string | null>(null);
    readonly showChannelSelector = input(true);
    readonly channelSelected = output<string>();
    readonly grab = output<void>();
    readonly testRead = output<void>();
    private readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
    private dragging = false;
    private start = { x: 0, y: 0, crop: { x: 0, y: 0 } };

    crop(): FormGroup { return this.profile().get('crop') as FormGroup; }

    startDrag(event: PointerEvent): void {
        const element = event.currentTarget as HTMLElement;
        element.setPointerCapture(event.pointerId);
        const crop = this.crop();
        this.dragging = true;
        this.start = { x: event.clientX, y: event.clientY, crop: { x: Number(crop.get('xFrac')?.value), y: Number(crop.get('yFrac')?.value) } };
        const move = (moveEvent: PointerEvent) => this.drag(moveEvent);
        const end = () => { this.dragging = false; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end, { once: true });
    }

    private drag(event: PointerEvent): void {
        if (!this.dragging) return;
        const bounds = this.viewport()?.nativeElement.getBoundingClientRect();
        if (!bounds) return;
        const crop = this.crop();
        crop.patchValue({ xFrac: clamp(this.start.crop.x + (event.clientX - this.start.x) / bounds.width, 0, 1 - Number(crop.get('wFrac')?.value)), yFrac: clamp(this.start.crop.y + (event.clientY - this.start.y) / bounds.height, 0, 1 - Number(crop.get('hFrac')?.value)) });
        crop.markAsDirty();
    }
}

function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }
