import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TitleCaptureListService } from '@iptvnator/services/title-capture-list';
import type { TitleCaptureTarget } from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from './channel-context-menu.component';

describe('ChannelContextMenuComponent', () => {
    let fixture: ComponentFixture<ChannelContextMenuComponent>;
    let selected: ReturnType<typeof signal<boolean>>;
    let save: jest.Mock;
    const host = window as unknown as { electron?: unknown };
    let previous: unknown;
    beforeEach(() => {
        previous = host.electron;
        host.electron = { scanOverlayTitles: () => undefined };
        selected = signal(false);
        save = jest.fn(async (_target, member) => selected.set(member));
        TestBed.configureTestingModule({
            imports: [ChannelContextMenuComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: TitleCaptureListService,
                    useValue: { contains: () => selected(), setSelected: save },
                },
            ],
        });
        fixture = TestBed.createComponent(ChannelContextMenuComponent);
    });
    afterEach(() => {
        host.electron = previous;
    });
    it.each(['m3u', 'xtream', 'stalker'] as const)(
        'adds and removes a source-scoped %s selection',
        async (source) => {
            fixture.componentRef.setInput('captureSource', source);
            fixture.componentRef.setInput(
                'capturePlaylistId',
                'example-source'
            );
            fixture.componentRef.setInput('captureChannel', {
                id: '42',
                xtream_id: 42,
                name: 'Example Cinema',
                url: 'https://stream.example/live.m3u8',
            });
            fixture.detectChanges();
            await fixture.whenStable();
            // Native hashing/module loading is outside Angular's stability tracking.
            for (
                let attempt = 0;
                attempt < 50 && !fixture.componentInstance.captureTarget();
                attempt++
            ) {
                await new Promise((done) => setTimeout(done, 2));
                fixture.detectChanges();
            }
            fixture.detectChanges();
            const target =
                fixture.componentInstance.captureTarget() as TitleCaptureTarget;
            expect(target.reference.provider).toBe(source);
            expect(target.playlistId).toBe('example-source');
            expect(JSON.stringify(target)).not.toContain('https://');
            await fixture.componentInstance.toggleCapture(target);
            expect(selected()).toBe(true);
            await fixture.componentInstance.toggleCapture(target);
            expect(selected()).toBe(false);
        }
    );
    it('hides the action without the scan capability', async () => {
        host.electron = undefined;
        fixture.componentRef.setInput('capturePlaylistId', 'example-source');
        fixture.componentRef.setInput('captureChannel', {
            id: '42',
            name: 'Example',
        });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(fixture.componentInstance.captureTarget()).toBeNull();
    });
});
