import { TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatDialog } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';

describe('EmbeddedMpvOverlayVisibilityService', () => {
    let service: EmbeddedMpvOverlayVisibilityService;
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: OverlayContainer,
                    useValue: { getContainerElement: () => container },
                },
                {
                    provide: MatDialog,
                    useValue: {
                        openDialogs: [],
                        afterOpened: new Subject(),
                        afterAllClosed: new Subject(),
                    },
                },
            ],
        });
        service = TestBed.inject(EmbeddedMpvOverlayVisibilityService);
    });

    it('hides only for intersecting channel menus while blocking shortcuts throughout', async () => {
        const host = document.createElement('div');
        host.getBoundingClientRect = () => new DOMRect(300, 50, 640, 360);
        const backdrop = document.createElement('div');
        backdrop.className = 'cdk-overlay-backdrop channel-context-menu-backdrop';
        const pane = document.createElement('div');
        pane.className = 'cdk-overlay-pane';
        pane.innerHTML = '<div class="channel-context-menu-panel"></div>';
        container.append(backdrop, pane);
        await Promise.resolve();

        expect(service.overlayActive()).toBe(true);
        pane.getBoundingClientRect = () => new DOMRect(100, 60, 200, 150);
        expect(service.hidesNativeVideo(host)).toBe(false);
        pane.getBoundingClientRect = () => new DOMRect(101, 60, 200, 150);
        expect(service.hidesNativeVideo(host)).toBe(true);
        pane.getBoundingClientRect = () => new DOMRect(400, 410, 200, 150);
        expect(service.hidesNativeVideo(host)).toBe(false);

        const other = document.createElement('div');
        other.className = 'cdk-overlay-backdrop';
        container.append(other);
        await Promise.resolve();
        expect(service.hidesNativeVideo(host)).toBe(true);
        container.replaceChildren();
        await Promise.resolve();
        expect(service.hidesNativeVideo(host)).toBe(false);
        expect(service.overlayActive()).toBe(false);
    });

    it('starts with no active overlay', () => {
        expect(service.overlayActive()).toBe(false);
    });

    it('treats a registered external modal surface like an open dialog', () => {
        // e.g. the workspace's phone context drawer — a plain DOM panel the
        // CDK-container observer can never see, but which must hide the
        // native-view video that paints above DOM stacking.
        const release = service.acquireExternalModalSurface();
        expect(service.overlayActive()).toBe(true);

        release();
        expect(service.overlayActive()).toBe(false);
    });

    it('stays active until every external surface is released', () => {
        const releaseFirst = service.acquireExternalModalSurface();
        const releaseSecond = service.acquireExternalModalSurface();

        releaseFirst();
        expect(service.overlayActive()).toBe(true);

        releaseSecond();
        expect(service.overlayActive()).toBe(false);
    });

    it('ignores a double release', () => {
        const releaseFirst = service.acquireExternalModalSurface();
        const releaseSecond = service.acquireExternalModalSurface();

        releaseFirst();
        releaseFirst();

        expect(service.overlayActive()).toBe(true);
        releaseSecond();
        expect(service.overlayActive()).toBe(false);
    });
});
