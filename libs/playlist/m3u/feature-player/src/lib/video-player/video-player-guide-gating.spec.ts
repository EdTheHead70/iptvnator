import { Clipboard } from '@angular/cdk/clipboard';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { BehaviorSubject, of } from 'rxjs';
import { ChannelVisibilityService } from '@iptvnator/ui/components';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import { Settings, VideoPlayer } from '@iptvnator/shared/interfaces';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import {
    activeChannel,
    buildAiringProgram,
    dataServiceMock,
    epgServiceMock,
    epgUrlSetting,
    epgViewMode,
    externalSession,
    player,
    playlistId,
    playlistsServiceMock,
    routerMock,
    sampleChannel,
    showCaptions,
    storeMock,
    stripCountryPrefix,
    syncStoreState,
    translateServiceProvider,
} from './video-player.spec-harness';

jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

/**
 * What may NOT open the programme guide. The guide mounts in the page flow,
 * so a fullscreen element or a dialog paints over it while it still owns the
 * keyboard. Kept apart from `video-player.component.spec.ts`, which sits at
 * the spec line budget; the template is reduced to the panel's `ng-template`
 * so no child stubs are needed.
 */
describe('VideoPlayerComponent — guide gating', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;
    /** The rail section is part of the route, so the view has to be drivable. */
    let routeParams: BehaviorSubject<{ id: string; view: string }>;

    function setFullscreenElement(element: Element | null): void {
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => element,
        });
    }

    /** A stand-in for the inline live player, inside the component's host. */
    function mountPlayerView(): HTMLElement {
        const playerView = document.createElement('app-web-player-view');
        fixture.nativeElement.appendChild(playerView);
        return playerView;
    }

    function pressGuideKey(target: EventTarget = document): void {
        target.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'g', bubbles: true })
        );
    }

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    beforeEach(async () => {
        setFullscreenElement(null);
        syncStoreState(sampleChannel);
        playlistId.set('playlist-1');
        player.set(VideoPlayer.VideoJs);
        showCaptions.set(false);
        stripCountryPrefix.set(false);
        externalSession.set(null);
        storeMock.dispatch.mockClear();
        routeParams = new BehaviorSubject<{ id: string; view: string }>({
            id: playlistId(),
            view: 'all',
        });

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            schemas: [NO_ERRORS_SCHEMA],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: routeParams,
                        queryParams: of({}),
                        snapshot: {
                            queryParams: {},
                        },
                    },
                },
                { provide: Router, useValue: routerMock },
                { provide: Store, useValue: storeMock },
                translateServiceProvider,
                { provide: DataService, useValue: dataServiceMock },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: true,
                        isElectron: false,
                        supportsRemoteControl: false,
                    },
                },
                { provide: PlaylistsService, useValue: playlistsServiceMock },
                { provide: EpgService, useValue: epgServiceMock },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: playlistId },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => false },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        showCaptions,
                        stripCountryPrefix,
                        m3uVodDetails: signal(true),
                        resolvedEpgViewMode: epgViewMode,
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: epgUrlSetting,
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({ player: player() } as Partial<Settings>)
                        ),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: externalSession },
                },
            ],
        })
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [],
                    template:
                        '<ng-template #fullscreenChannelPanel></ng-template>',
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture?.destroy();
        setFullscreenElement(null);
        document
            .querySelectorAll('.cdk-overlay-container, [role="dialog"]')
            .forEach((element) => element.remove());
    });

    it('follows the playlist visibility toggle while the guide is open', () => {
        const visibility = TestBed.inject(ChannelVisibilityService);
        component.openGuide();
        expect(component.guideChannels()).toEqual([sampleChannel]);
        visibility.hide(playlistId(), sampleChannel);
        expect(component.guideChannels()).toEqual([]);
        visibility.toggle(playlistId());
        expect(component.guideChannels()).toEqual([sampleChannel]);
        visibility.toggle(playlistId());
        expect(component.guideChannels()).toEqual([]);
        visibility.unhide(playlistId(), sampleChannel);
        expect(component.guideChannels()).toEqual([sampleChannel]);
    });

    it('leaves the guide closed while the live player owns fullscreen', () => {
        expect(component.canOpenGuide()).toBe(true);
        setFullscreenElement(mountPlayerView());

        pressGuideKey();

        // The fullscreen surface paints over the page: the guide would be
        // invisible there and still swallow the keys.
        expect(component.guideOpen()).toBe(false);
        component.openGuide();
        expect(component.guideOpen()).toBe(false);

        setFullscreenElement(null);
        pressGuideKey();
        expect(component.guideOpen()).toBe(true);
    });

    it('leaves the guide closed while any element is fullscreen', () => {
        const other = document.createElement('div');
        document.body.appendChild(other);
        setFullscreenElement(other);

        component.openGuide();

        expect(component.guideOpen()).toBe(false);
        other.remove();
    });

    it('leaves the guide closed while a dialog is open', () => {
        const overlayContainer = document.createElement('div');
        overlayContainer.className = 'cdk-overlay-container';
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        const dialogButton = document.createElement('button');
        dialog.appendChild(dialogButton);
        overlayContainer.appendChild(dialog);
        document.body.appendChild(overlayContainer);

        // The header action and the command palette go through `openGuide()`
        // without an event to inspect.
        component.openGuide();
        expect(component.guideOpen()).toBe(false);

        // A G from a focused control inside the dialog belongs to the dialog.
        pressGuideKey(dialogButton);
        expect(component.guideOpen()).toBe(false);

        overlayContainer.remove();
        pressGuideKey();
        expect(component.guideOpen()).toBe(true);

        // Once open, a G from inside a dialog must not close it either.
        document.body.appendChild(overlayContainer);
        pressGuideKey(dialogButton);
        expect(component.guideOpen()).toBe(true);
        overlayContainer.remove();
    });
    it('opens the guide from its rail section without a playing channel', async () => {
        // Nothing is playing: the guide is a page of its own, so it cannot
        // depend on a channel to host it.
        syncStoreState(null);
        routeParams.next({ id: playlistId(), view: 'guide' });

        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.guideView()).toBe(true);
        expect(component.guideOpen()).toBe(true);
    });

    it('closes the guide section back to the channel list', async () => {
        syncStoreState(null);
        routeParams.next({ id: playlistId(), view: 'guide' });
        fixture.detectChanges();
        await fixture.whenStable();
        routerMock.navigate.mockClear();

        component.closeGuide();

        // A closed page must leave a channel list behind, not an empty view.
        expect(routerMock.navigate).toHaveBeenCalledWith(['../all'], {
            relativeTo: expect.anything(),
        });
    });

    it('closes the guide section onto the channel picked in the guide', async () => {
        syncStoreState(null);
        routeParams.next({ id: playlistId(), view: 'guide' });
        fixture.detectChanges();
        await fixture.whenStable();
        routerMock.navigate.mockClear();

        component.onGuideChannelActivated();
        component.closeGuide();

        // The groups view selects the playing channel's group, so the row the
        // viewer picked is there instead of lost in every channel at once.
        expect(routerMock.navigate).toHaveBeenCalledWith(['../groups'], {
            relativeTo: expect.anything(),
        });

        // The pick is spent: a later close goes back to the flat list.
        routerMock.navigate.mockClear();
        component.closeGuide();
        expect(routerMock.navigate).toHaveBeenCalledWith(['../all'], {
            relativeTo: expect.anything(),
        });
    });

    it('leaves the guide section with Escape while the rail link holds focus', async () => {
        syncStoreState(null);
        routeParams.next({ id: playlistId(), view: 'guide' });
        fixture.detectChanges();
        await fixture.whenStable();
        routerMock.navigate.mockClear();
        const railLink = document.createElement('a');
        document.body.appendChild(railLink);
        railLink.focus();

        railLink.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
            })
        );

        expect(routerMock.navigate).toHaveBeenCalledWith(['../all'], {
            relativeTo: expect.anything(),
        });
        railLink.remove();
    });

    it('closes an open guide when the route leaves the guide section', async () => {
        syncStoreState(null);
        routeParams.next({ id: playlistId(), view: 'guide' });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.guideOpen()).toBe(true);

        routeParams.next({ id: playlistId(), view: 'all' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.guideOpen()).toBe(false);
    });

    it('copies the archive URL without dispatching playback or opening the guide', async () => {
        const copy = jest
            .spyOn(TestBed.inject(Clipboard), 'copy')
            .mockReturnValue(true);
        activeChannel.set({
            ...sampleChannel,
            catchup: { type: 'shift', days: '7' },
        });
        const program = buildAiringProgram('Archive');
        fixture.detectChanges();
        await fixture.whenStable();
        storeMock.dispatch.mockClear();
        component.onTimelineProgramActivated({
            type: 'copy-catchup-url',
            program,
        });
        await fixture.whenStable();
        expect(copy).toHaveBeenCalledWith(
            expect.stringContaining(`utc=${program.startTimestamp}`)
        );
        expect(storeMock.dispatch).not.toHaveBeenCalled();
        copy.mockRestore();
    });
});
