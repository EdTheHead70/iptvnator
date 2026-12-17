import { computed, Injectable, inject, signal } from '@angular/core';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatDialog } from '@angular/material/dialog';

@Injectable({ providedIn: 'root' })
export class EmbeddedMpvOverlayVisibilityService {
    // Keep input blocked for the whole menu, even beside the video.
    private readonly surface = signal<boolean | readonly HTMLElement[]>(false);
    readonly overlayActive = computed(() => !!this.surface());

    hidesNativeVideo(host: HTMLElement): boolean {
        const surface = this.surface();
        if (typeof surface === 'boolean') return surface;
        const video = host.getBoundingClientRect();
        return surface.some(panel => {
            // Material animates the panel. Its CDK pane has the final bounds.
            const menu = (panel.closest('.cdk-overlay-pane') ?? panel).getBoundingClientRect();
            return menu.width > 0 && menu.height > 0 &&
                menu.left < video.right && menu.right > video.left &&
                menu.top < video.bottom && menu.bottom > video.top;
        });
    }

    private readonly overlayContainer = inject(OverlayContainer);
    private readonly dialog = inject(MatDialog);
    private observer: MutationObserver | null = null;
    private externalModalSurfaces = 0;

    constructor() {
        this.dialog.afterOpened.subscribe(() => this.recompute());
        this.dialog.afterAllClosed.subscribe(() => this.recompute());

        if (typeof MutationObserver !== 'undefined') {
            const container = this.overlayContainer.getContainerElement();
            this.observer = new MutationObserver(() => this.recompute());
            this.observer.observe(container, {
                childList: true,
                subtree: true,
            });
        }

        this.recompute();
    }

    /**
     * Registers a modal surface that does not live in the CDK overlay
     * container — e.g. the workspace's phone context drawer, a plain
     * translate-in DOM panel. The native-view video surface paints above
     * DOM stacking, so any such surface must hide it exactly like a
     * Material dialog does. Returns a release function; releasing twice is
     * a no-op so effect cleanups can call it defensively.
     */
    acquireExternalModalSurface(): () => void {
        this.externalModalSurfaces += 1;
        this.recompute();

        let released = false;
        return () => {
            if (released) {
                return;
            }
            released = true;
            this.externalModalSurfaces -= 1;
            this.recompute();
        };
    }

    private recompute(): void {
        const dialogOpen = this.dialog.openDialogs.length > 0;
        const container = this.overlayContainer.getContainerElement();
        if (dialogOpen || this.externalModalSurfaces > 0 ||
            container.querySelector('.cdk-overlay-backdrop:not(.channel-context-menu-backdrop)')) {
            this.surface.set(true);
            return;
        }
        const panels = container.querySelectorAll<HTMLElement>('.channel-context-menu-panel');
        this.surface.set(panels.length ? Array.from(panels) : false);
    }
}
