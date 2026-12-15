import { ChangeDetectionStrategy, Component, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';

@Component({
    selector: 'app-settings-capture-region',
    imports: [MatButtonModule, ReactiveFormsModule],
    template: `
        <div class="capture-region">
            <div class="capture-region__zoom">
                <button type="button" (click)="setZoom(zoom() - 0.25)" [disabled]="zoom() <= 1">−</button>
                <span>{{ zoom() * 100 }}%</span>
                <button type="button" (click)="setZoom(zoom() + 0.25)" [disabled]="zoom() >= 3">+</button>
            </div>
            @if (showChannelSelector()) { <label>Channel
                <select [value]="selectedChannelUrl() ?? ''" (change)="channelSelected.emit($any($event.target).value)">
                    <option value="">Select a channel</option>
                    @for (channel of channels(); track channel.url) { <option [value]="channel.url">{{ channel.name || channel.url }}</option> }
                </select>
            </label> }
            <div #viewport class="capture-region__viewport">
                @if (previewUrl()) {
                    <img [src]="previewUrl()" alt="Captured video frame" draggable="false" [style.transform]="'scale(' + zoom() + ')'" />
                    @for (profile of profiles(); let index = $index; track index) {
                        <div class="capture-region__box" [class.capture-region__box--date]="index === 1" [style.left.%]="crop(profile).get('xFrac')?.value * 100" [style.top.%]="crop(profile).get('yFrac')?.value * 100" [style.width.%]="crop(profile).get('wFrac')?.value * 100" [style.height.%]="crop(profile).get('hFrac')?.value * 100" [style.transform]="'scale(' + zoom() + ')'" (pointerdown)="startDrag($event, index)"><span class="capture-region__label">{{ index === 0 ? 'Title' : 'Date' }}</span><span class="capture-region__handle" (pointerdown)="startResize($event, index)"></span></div>
                    }
                } @else {
                    <p>No captured frame yet. Select a channel and grab a frame.</p>
                }
            </div>
        </div>
    `,
    styles: [`
        .capture-region { display: flex; flex-direction: column; gap: 8px; }
        .capture-region__zoom { display:flex; align-items:center; gap:8px; }
        .capture-region__zoom button { min-width:28px; }
        .capture-region__viewport { position: relative; width: min(640px, 100%); min-height: 180px; display: grid; place-items: center; background: #111; overflow: hidden; }
        .capture-region__viewport img { display: block; width: 100%; user-select: none; }
        .capture-region__viewport img { transform-origin: top left; }
        .capture-region__box { position: absolute; border: 3px solid #39e75f; background: rgb(57 231 95 / 14%); cursor: move; touch-action: none; }
        .capture-region__box { transform-origin: top left; }
        .capture-region__box--date { border-color: #42a5f5; background: rgb(66 165 245 / 14%); }
        .capture-region__handle { position:absolute; right:-6px; bottom:-6px; width:12px; height:12px; border-radius:50%; background:currentColor; cursor:nwse-resize; }
        .capture-region__label { position:absolute; left:0; top:0; padding:2px 5px; color:#111; background:currentColor; font:600 11px/1.2 sans-serif; white-space:nowrap; transform:translateY(-100%); }
        .capture-region__box--date { color:#42a5f5; }
        .capture-region__box:not(.capture-region__box--date) { color:#39e75f; }
        .capture-region__viewport p { color: #ddd; padding: 24px; }
    `],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsCaptureRegionComponent {
    readonly profiles = input<readonly FormGroup[]>([]);
    readonly previewUrl = input<string | null>(null);
    readonly channels = input<readonly { name?: string; url?: string }[]>([]);
    readonly selectedChannelUrl = input<string | null>(null);
    readonly showChannelSelector = input(true);
    readonly channelSelected = output<string>();
    readonly grab = output<void>();
    readonly testRead = output<void>();
    readonly zoom = signal(1);
    private readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
    private dragging = false;
    private start = { x: 0, y: 0, index: 0, resize: false, crop: { x: 0, y: 0, w: 0, h: 0 } };

    crop(profile: FormGroup): FormGroup {
        return (profile.get('crop') as FormGroup | null) ?? profile;
    }

    setZoom(value: number): void { this.zoom.set(Math.min(3, Math.max(1, value))); }

    startDrag(event: PointerEvent, index: number): void { this.beginPointer(event, index, false); }

    startResize(event: PointerEvent, index: number): void { event.stopPropagation(); this.beginPointer(event, index, true); }

    private beginPointer(event: PointerEvent, index: number, resize: boolean): void {
        const element = event.currentTarget as HTMLElement;
        element.setPointerCapture(event.pointerId);
        const crop = this.crop(this.profiles()[index]);
        this.dragging = true;
        this.start = { x: event.clientX, y: event.clientY, index, resize, crop: { x: Number(crop.get('xFrac')?.value), y: Number(crop.get('yFrac')?.value), w: Number(crop.get('wFrac')?.value), h: Number(crop.get('hFrac')?.value) } };
        const move = (moveEvent: PointerEvent) => this.drag(moveEvent);
        const end = () => { this.dragging = false; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end, { once: true });
    }

    private drag(event: PointerEvent): void {
        if (!this.dragging) return;
        const bounds = this.viewport()?.nativeElement.getBoundingClientRect();
        if (!bounds) return;
        const crop = this.crop(this.profiles()[this.start.index]);
        const dx = (event.clientX - this.start.x) / bounds.width / this.zoom();
        const dy = (event.clientY - this.start.y) / bounds.height / this.zoom();
        crop.patchValue(this.start.resize
            ? { wFrac: clamp(this.start.crop.w + dx, 0.02, 1 - this.start.crop.x), hFrac: clamp(this.start.crop.h + dy, 0.02, 1 - this.start.crop.y) }
            : { xFrac: clamp(this.start.crop.x + dx, 0, 1 - this.start.crop.w), yFrac: clamp(this.start.crop.y + dy, 0, 1 - this.start.crop.h) });
        crop.markAsDirty();
    }
}

function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }
