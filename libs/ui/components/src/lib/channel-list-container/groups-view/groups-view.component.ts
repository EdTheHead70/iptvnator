import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import { KeyValue, TitleCasePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OutputEmitterRef,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    resolveChannelEpgLookupKey,
    ExternalPlayerHeaderFallback,
} from '@iptvnator/m3u-state';
import {
    EpgPreferencesService,
    ParentalLockService,
    SettingsStore,
    StreamProbeService,
    StreamTestResultStoreService,
} from '@iptvnator/services';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { buildChannelEpgMetadataMap } from '../epg-enrichment.util';
import {
    PlaylistChannelSortMode,
    getPlaylistChannelSortModeLabelKey,
    persistPlaylistChannelSortMode,
    restorePlaylistChannelSortMode,
    sortPlaylistChannelItems,
} from '../channel-list-sort.util';
import {
    resolveChannelLogo,
    resolvePlaylistLogo,
} from '../channel-logo-fallback.util';
import { isSameChannelEntry } from '../../../../../playlist/m3u/feature-player/src/lib/epg-guide/channel-entry-identity.util';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../../menu-item-radio/menu-item-radio.directive';
import { CategoryLockMenuComponent } from '../../category-lock-menu/category-lock-menu.component';
import { ResizableDirective } from '../../resizable/resizable.directive';
import {
    GroupManagementDialogComponent,
    GroupManagementDialogGroup,
} from './group-management-dialog/group-management-dialog.component';
import { dialogSize } from '../../../../dialog/src/lib/dialog-shell/dialog-size';
import { GroupStreamTestDialogComponent } from './group-stream-test-dialog.component';
import {
    HiddenChannelsDialogComponent,
    HiddenChannelsDialogEntry,
} from './hidden-channels-dialog/hidden-channels-dialog.component';
import { createGroupsRailReveal } from './groups-rail-reveal';

const GROUP_SORT_STORAGE_KEY = 'm3u-groups-sort-mode';
const GROUP_CHANNEL_SORT_STORAGE_KEY = 'm3u-groups-channel-sort-mode';
const GROUP_POSITION_STORAGE_KEY = 'm3u-groups-position';
/** Rail width inside the fullscreen channel panel; see the `compact` input. */
const COMPACT_GROUPS_NAV_WIDTH = 148;

interface GroupView {
    readonly channels: Channel[];
    readonly count: number;
    readonly key: string;
}

interface FilteredGroupView {
    readonly channels: Channel[];
    readonly count: number;
    readonly key: string;
    readonly titleMatches: boolean;
}

@Component({
    selector: 'app-groups-view',
    templateUrl: './groups-view.component.html',
    styleUrls: ['./groups-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ChannelContextMenuComponent,
        CategoryLockMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        ResizableDirective,
        ScrollingModule,
        TitleCasePipe,
        TranslatePipe,
    ],
})
export class GroupsViewComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }
    private readonly hostEl = inject(ElementRef<HTMLElement>);

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly groupSearchInput =
        viewChild<ElementRef<HTMLInputElement>>('groupSearchInput');

    /** Grouped channels object */
    readonly groupedChannels = input.required<{ [key: string]: Channel[] }>();
    readonly searchTerm = input('');
    readonly titleKey = input('CHANNELS.GROUPS');
    /**
     * The selected group's title / sort / collapse header over the channel
     * pane. Off inside the fullscreen channel panel; the groups rail keeps
     * its own header since it carries the group search.
     */
    readonly showHeader = input(true);
    /**
     * Inside the fullscreen channel panel (≤400px wide): the groups rail is
     * pinned to {@link COMPACT_GROUPS_NAV_WIDTH} with no resize handle, and
     * the sidebar's persisted `m3u-groups-nav-width` — up to 320px — is
     * neither read nor written, since it would leave the channel pane a few
     * dozen pixels wide.
     */
    readonly compact = input(false);
    readonly navMinWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 164
    );
    readonly navMaxWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 320
    );
    readonly navDefaultWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 208
    );
    /** A key of its own, so the pinned width never overwrites the sidebar's. */
    readonly navStorageKey = computed(() =>
        this.compact()
            ? 'm3u-groups-nav-width-fullscreen'
            : 'm3u-groups-nav-width'
    );

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();
    /** Settings → EPG: show the EPG icon instead of the playlist logo. */
    readonly preferEpgIcons = input(false);

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();
    readonly openOnDoubleClick = input(false);

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();
    readonly activeChannel = input<Channel | null | undefined>();

    /** Set of favorite channel URLs */
    readonly favoriteIds = input<Set<string>>(new Set());
    readonly hiddenGroupTitles = input<string[]>([]);
    /**
     * Parental lock. `lockedGroupTitles` is `null` while the lock feature is
     * off (no toggles in the dialog); `managementGroups` lists EVERY group
     * of the playlist, locked ones included, because `groupedChannels`
     * arrives with the withheld groups already removed.
     */
    /**
     * The playlist the groups belong to. The management dialog's result is
     * applied only while it is still the open one: the host saves hidden
     * and locked groups under the CURRENT playlist.
     */
    readonly playlistId = input<string | null>(null);
    readonly probePlaylistHeaders = input<ExternalPlayerHeaderFallback | null>(
        null
    );
    readonly streamProbe = inject(StreamProbeService);
    private readonly streamTestStore = inject(StreamTestResultStoreService);
    private groupContextPlaylistId: string | null = null;

    /** View filters for test outcomes and hidden channels (per session). */
    readonly hideFailedChannels = signal(false);
    readonly showHiddenChannels = signal(false);

    /** Last group-test outcome per channel URL; empty until loaded. */
    readonly testResultMap = computed(
        () => this.streamTestStore.resultsFor(this.playlistId() ?? '')()
    );
    readonly hiddenUrlSet = computed(
        () => this.streamTestStore.hiddenFor(this.playlistId() ?? '')()
    );

    /** Channel URLs whose last group test failed. */
    readonly failedUrlSet = computed(() => {
        const failed = new Set<string>();
        for (const [url, result] of Object.entries(
            this.testResultMap()
        )) {
            if (result.status === 'fail') {
                failed.add(url);
            }
        }
        return failed;
    });
    readonly lockedGroupTitles = input<string[] | null>(null);
    readonly managementGroups = input<GroupManagementDialogGroup[] | null>(
        null
    );
    /** Groups the active lock withholds; > 0 renders the unlock row. */
    readonly withheldGroupCount = input(0);

    /** Current outer sidebar width */
    readonly sidebarWidth = input<number | null>(null);

    /** Emits when a channel is selected */
    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();

    /** Emits when favorite is toggled */
    readonly favoriteToggled = output<{
        channel: Channel;
        event: MouseEvent;
    }>();

    /** Emits while the groups rail requests a larger total sidebar width */
    readonly sidebarWidthRequested = output<number>();

    /** Emits when the groups rail resize ends */
    readonly sidebarWidthRequestEnded = output<number>();
    readonly hiddenGroupTitlesChanged = output<string[]>();
    readonly lockedGroupTitlesChanged = output<string[]>();
    /** Right-click toggle of ONE group; the host applies it in the lock store's queue. */
    readonly groupLockToggled = output<{ groupKey: string; locked: boolean }>();

    /** Emits when the user clicks the inline collapse toggle in the groups header */
    readonly sidebarToggleRequested = output<void>();

    /**
     * The group currently shown in the channel pane, by title. Emitted for
     * both manual clicks and the auto-selection below, so a host can follow
     * what the user is looking at — the M3U player seeds the programme
     * guide's initial scope from it.
     */
    readonly selectedGroupChange = output<string | null>();

    private readonly groupLockMenu =
        viewChild<CategoryLockMenuComponent>('groupLockMenu');
    private groupLockKey: string | null = null;

    readonly groupSortModes: PlaylistChannelSortMode[] = [
        'server',
        'name-asc',
        'name-desc',
    ];
    readonly groupSortMode = signal<PlaylistChannelSortMode>(
        restorePlaylistChannelSortMode(GROUP_SORT_STORAGE_KEY)
    );

    setGroupSortMode(mode: PlaylistChannelSortMode): void {
        this.groupSortMode.set(mode);
        persistPlaylistChannelSortMode(GROUP_SORT_STORAGE_KEY, mode);
    }

    readonly isGroupSearchOpen = signal(false);
    readonly localGroupSearchTerm = signal('');
    readonly selectedGroupKey = signal<string | null>(null);
    readonly channelsViewport = viewChild(CdkVirtualScrollViewport);
    readonly groupChannelSortMode = signal<PlaylistChannelSortMode>(
        restorePlaylistChannelSortMode(GROUP_CHANNEL_SORT_STORAGE_KEY)
    );
    readonly groupChannelSortLabelKey = computed(() =>
        getPlaylistChannelSortModeLabelKey(this.groupChannelSortMode())
    );
    readonly hasSearchQuery = computed(
        () =>
            this.searchTerm().trim().length > 0 ||
            this.localGroupSearchTerm().trim().length > 0
    );
    readonly itemSize = computed(() => (this.shouldShowEpg() ? 68 : 52));
    readonly contextMenuChannel = signal<Channel | null>(null);

    private previousActiveGroupKey: string | null = null;
    private preservedContentWidth = 0;
    /** The outer sidebar's width when a rail resize started. */
    private sidebarWidthAtResizeStart: number | null = null;

    constructor() {
        effect(() => {
            if (this.playlistId() !== null) {
                void this.streamTestStore.ensureLoaded();
            }
        });

        effect(() => {
            const filteredGroups = this.filteredGroups();
            const visibleGroupKeys = new Set(
                filteredGroups.map((group) => group.key)
            );
            const currentSelection = this.selectedGroupKey();
            const activeGroupKey = this.activeChannelGroupKey();
            const activeGroupChanged =
                activeGroupKey !== this.previousActiveGroupKey;

            this.previousActiveGroupKey = activeGroupKey;

            let nextSelection: string | null = null;

            if (
                activeGroupChanged &&
                activeGroupKey &&
                visibleGroupKeys.has(activeGroupKey)
            ) {
                nextSelection = activeGroupKey;
            } else if (
                currentSelection &&
                visibleGroupKeys.has(currentSelection)
            ) {
                nextSelection = currentSelection;
            } else if (this.restoreGroup(visibleGroupKeys)) {
                nextSelection = this.restoreGroup(visibleGroupKeys);
            } else if (activeGroupKey && visibleGroupKeys.has(activeGroupKey)) {
                nextSelection = activeGroupKey;
            } else {
                nextSelection = filteredGroups[0]?.key ?? null;
            }

            if (nextSelection !== currentSelection) {
                this.selectedGroupKey.set(nextSelection);
            }
        });

        // A signal effect only re-runs when the value actually changes, so
        // this emits once per selection — `selectGroup()` included, since it
        // writes the same signal.
        effect(() => {
            const group = this.selectedGroupKey();
            this.selectedGroupChange.emit(group);
            if (group) {
                this.persistPosition(group, this.restoreChannelIndex(group));
                queueMicrotask(() => {
                    const index = this.restoreChannelIndex(group);
                    if (index > 0) this.channelsViewport()?.scrollToIndex(index);
                });
            }
        });

        // Reveal lifecycle lives in its own controller: this component
        // only wires its selection and rows to it.
        createGroupsRailReveal({
            host: this.hostEl.nativeElement,
            selectedGroupKey: this.selectedGroupKey,
            rowsChanged: () => this.filteredGroups(),
        });

        effect(() => {
            if (!this.isGroupSearchOpen()) {
                return;
            }

            queueMicrotask(() => {
                this.groupSearchInput()?.nativeElement.focus();
            });
        });
    }

    readonly allGroups = computed<GroupView[]>(() => {
        const grouped = this.groupedChannels();
        const groups = Object.entries(grouped).map(([key, channels]) => ({
            channels,
            count: channels.length,
            key,
        }));

        return this.groupSortMode() === 'server'
            ? groups.sort(this.groupsComparator)
            : [
                  ...sortPlaylistChannelItems(
                      groups,
                      this.groupSortMode(),
                      (group) => group.key
                  ),
              ];
    });

    readonly visibleGroups = computed(() => {
        const hiddenGroupTitles = new Set(this.hiddenGroupTitles());

        return this.allGroups().filter(
            (group) =>
                !hiddenGroupTitles.has(group.key) && group.channels.length > 0
        );
    });

    readonly workspaceFilteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.searchTerm().trim());
        const groups = this.visibleGroups();

        if (!term) {
            return groups.map((group) => ({
                channels: group.channels,
                count: group.count,
                key: group.key,
                titleMatches: false,
            }));
        }

        return groups.reduce<FilteredGroupView[]>((acc, group) => {
            const titleMatches = foldSearchText(group.key).includes(term);
            const channels = titleMatches
                ? group.channels
                : group.channels.filter((channel) =>
                      foldSearchText(`${channel.name ?? ''}`).includes(term)
                  );

            if (channels.length === 0) {
                return acc;
            }

            acc.push({
                channels,
                count: channels.length,
                key: group.key,
                titleMatches,
            });
            return acc;
        }, []);
    });

    readonly filteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.localGroupSearchTerm().trim());
        const groups = this.workspaceFilteredGroups();

        if (!term) {
            return groups;
        }

        return groups.filter((group) =>
            foldSearchText(group.key).includes(term)
        );
    });

    readonly hasAnyGroups = computed(() => this.allGroups().length > 0);

    readonly selectedGroup = computed(() => {
        const selectedGroupKey = this.selectedGroupKey();
        return (
            this.filteredGroups().find(
                (group) => group.key === selectedGroupKey
            ) ?? null
        );
    });

    /**
     * Channels for the currently selected group, sorted but NOT cloned.
     * Recomputes only when the selected group or sort mode changes — no longer
     * tied to progressTick, so we don't re-sort/re-allocate every 30 s.
     */
    readonly selectedGroupChannels = computed<readonly Channel[]>(() => {
        const group = this.selectedGroup();
        const sortMode = this.groupChannelSortMode();

        if (!group) {
            return [];
        }

        const channels = sortPlaylistChannelItems(
            group.channels,
            sortMode,
            (channel) => channel?.name
        );
        const showHidden = this.showHiddenChannels();
        const hideFailed = this.hideFailedChannels();
        if (!showHidden && !hideFailed) {
            return channels;
        }
        const hiddenUrls = this.hiddenUrlSet();
        const failedUrls = this.failedUrlSet();
        return channels.filter((channel) => {
            if (hiddenUrls.has(channel?.url) && !showHidden) return false;
            if (hideFailed && failedUrls.has(channel?.url)) return false;
            return true;
        });
    });

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key. Rebuilt every
     * progressTick (~30 s) but only contains entries for channels with EPG
     * data — typically a small fraction of the playlist. Replaces the previous
     * spread-clone-every-channel pattern.
     */
    readonly epgMetadataMap = computed(() => {
        // Read progressTick to create a dependency for the ~30s progress refresh.
        this.progressTick();
        // Progress is measured in the provider's EPG clock: the map keeps the
        // raw programme rows and the item shifts their times for display.
        return buildChannelEpgMetadataMap(
            this.channelEpgMap(),
            epgProviderClockMs(
                Date.now(),
                this.settingsStore.resolvedEpgOffsetMinutes()
            )
        );
    });

    /** Resolves the EPG lookup key the side-car map is keyed by. */
    getChannelEpgKey(channel: Channel): string {
        return resolveChannelEpgLookupKey(channel) ?? '';
    }

    /** Resolves the channel logo. Called per visible row from the template. */
    getPlaylistLogoForChannel(channel: Channel): string {
        return resolvePlaylistLogo(channel);
    }

    getLogoForChannel(channel: Channel): string {
        return resolveChannelLogo(
            channel,
            this.channelIconMap(),
            this.preferEpgIcons()
        );
    }

    isChannelActive(channel: Channel): boolean {
        const active = this.activeChannel();
        return !!active && isSameChannelEntry(channel, active);
    }

    private readonly groupKeyByChannelUrl = computed(() => {
        const groupKeys = new Map<string, string>();

        for (const [groupKey, channels] of Object.entries(
            this.groupedChannels()
        )) {
            for (const channel of channels) {
                const channelUrl = channel.url;
                if (!groupKeys.has(channelUrl)) {
                    groupKeys.set(channelUrl, groupKey);
                }
            }
        }

        return groupKeys;
    });

    readonly activeChannelGroupKey = computed(() => {
        const active = this.activeChannel();
        if (active) {
            // Duplicate stream URLs may sit in several groups: pick the group
            // that actually holds the active entry, not the first URL match.
            for (const [groupKey, channels] of Object.entries(
                this.groupedChannels()
            )) {
                if (
                    channels.some((channel) =>
                        isSameChannelEntry(channel, active)
                    )
                ) {
                    return groupKey;
                }
            }
        }

        const activeChannelUrl = this.activeChannelUrl();
        if (!activeChannelUrl) {
            return null;
        }

        return this.groupKeyByChannelUrl().get(activeChannelUrl) ?? null;
    });

    selectGroup(groupKey: string): void {
        this.selectedGroupKey.set(groupKey);
    }

    saveChannelScroll(index: number): void {
        const group = this.selectedGroupKey();
        if (group) this.persistPosition(group, index);
    }

    private positionStorageKey(): string {
        return `${GROUP_POSITION_STORAGE_KEY}:${this.playlistId() ?? 'default'}`;
    }

    private readPositions(): Record<string, number> {
        try {
            return JSON.parse(localStorage.getItem(this.positionStorageKey()) ?? '{}') as Record<string, number>;
        } catch {
            return {};
        }
    }

    private restoreGroup(visible: Set<string>): string | null {
        const positions = this.readPositions();
        return Object.keys(positions).find((key) => visible.has(key)) ?? null;
    }

    private restoreChannelIndex(group: string): number {
        const value = this.readPositions()[group];
        return Number.isFinite(value) ? Math.max(0, value) : 0;
    }

    private persistPosition(group: string, index: number): void {
        try {
            localStorage.setItem(
                this.positionStorageKey(),
                JSON.stringify({ ...this.readPositions(), [group]: index }),
            );
        } catch {
            // Position restoration is best-effort when storage is unavailable.
        }
    }

    closeGroupSearch(): void {
        this.localGroupSearchTerm.set('');
        this.isGroupSearchOpen.set(false);
    }

    toggleGroupSearch(): void {
        if (this.isGroupSearchOpen()) {
            this.closeGroupSearch();
            return;
        }

        this.isGroupSearchOpen.set(true);
    }

    updateGroupSearchTerm(value: string): void {
        this.localGroupSearchTerm.set(value);
    }

    /**
     * Right-click accelerator of the parental lock for one group; the host
     * persists the emitted list exactly as it does for the dialog. No menu
     * while the feature is off (`lockedGroupTitles` is null then).
     */
    onGroupContextMenu(groupKey: string, event: MouseEvent): void {
        const locked = this.lockedGroupTitles();
        this.groupLockKey = groupKey;
        this.groupContextPlaylistId = this.playlistId();
        this.groupLockMenu()?.open(event, locked?.includes(groupKey) ?? false);
    }

    toggleFailedChannelsVisibility(): void {
        this.hideFailedChannels.update((value) => !value);
    }

    toggleHiddenChannelsVisibility(): void {
        this.showHiddenChannels.update((value) => !value);
    }

    testGroupChannels(): void {
        if (
            !this.streamProbe.isAvailable ||
            this.groupContextPlaylistId !== this.playlistId()
        )
            return;
        const key = this.groupLockKey;
        const channels = key === null ? undefined : this.groupedChannels()[key];
        if (!channels?.length) return;
        this.dialog.open(GroupStreamTestDialogComponent, {
            ...dialogSize('lg'),
            data: {
                groupName: key,
                playlistId: this.playlistId(),
                channels,
                settings: this.settingsStore.streamTesting?.(),
                playlistHeaders: this.probePlaylistHeaders(),
            },
        });
    }

    /**
     * Emitted at once: the host asks for the PIN itself, after capturing the
     * playlist the toggle belongs to — this view does not know it, and the
     * user may navigate while the (lazily loaded) prompt is pending.
     */
    onGroupLockToggle(lock: boolean): void {
        const groupKey = this.groupLockKey;
        this.groupLockKey = null;
        if (groupKey === null || this.lockedGroupTitles() === null) {
            return;
        }
        this.groupLockToggled.emit({ groupKey, locked: lock });
    }

    async requestParentalUnlock(): Promise<void> {
        await this.parentalLock.requestUnlock();
    }

    async openGroupManagement(): Promise<void> {
        // The dialog lists every group by name, locked ones included, and can
        // rewrite the locks — so it sits behind the PIN like the portal
        // dialogs do.
        const playlistId = this.playlistId();
        if (
            !(await this.parentalLock.requestUnlock()) ||
            this.playlistId() !== playlistId
        ) {
            return;
        }
        const groups =
            this.managementGroups() ??
            this.allGroups().map<GroupManagementDialogGroup>(
                ({ key, count }) => ({
                    key,
                    count,
                })
            );
        // Lock toggles only from a lock store that was read: a draft built
        // from the empty fail-closed snapshot would, if storage recovered by
        // Save, replace the real locks with nothing. Hidden groups stay
        // editable either way.
        const lockedGroupTitles =
            this.lockedGroupTitles() !== null &&
            playlistId &&
            (await this.parentalLock.ensureLocksReadable()) &&
            this.playlistId() === playlistId
                ? this.parentalLock.lockedGroupTitles(playlistId)
                : null;
        // Relocked while the store was being read: the dialog lists every
        // group, locked ones included.
        if (this.parentalLock.active() || this.playlistId() !== playlistId) {
            return;
        }
        const dialogRef = this.dialog.open(GroupManagementDialogComponent, {
            data: {
                groups,
                hiddenGroupTitles: this.hiddenGroupTitles(),
                ...(lockedGroupTitles ? { lockedGroupTitles } : {}),
            },
            ...dialogSize('md'),
        });

        dialogRef.afterClosed().subscribe((result) => {
            if (result === undefined || this.playlistId() !== playlistId) {
                return;
            }

            this.hiddenGroupTitlesChanged.emit(result.hiddenGroupTitles);
            if (result.lockedGroupTitles) {
                this.lockedGroupTitlesChanged.emit(result.lockedGroupTitles);
            }
        });
    }

    setGroupChannelSortMode(mode: PlaylistChannelSortMode): void {
        this.groupChannelSortMode.set(mode);
        persistPlaylistChannelSortMode(GROUP_CHANNEL_SORT_STORAGE_KEY, mode);
    }

    onGroupsNavResizeStart(): void {
        if (this.compact()) return;
        this.preservedContentWidth =
            this.measureContentPanelWidth() + this.measureSidebarChrome();
        this.sidebarWidthAtResizeStart = this.sidebarWidth();
    }

    onGroupsNavWidthChange(width: number): void {
        // The pinned panel rail must never ask the page's sidebar to resize.
        if (this.compact()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequested);
    }

    onGroupsNavResizeEnd(width: number): void {
        if (this.compact()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequestEnded);
        this.preservedContentWidth = 0;
    }

    /**
     * The rail's edge did not move (a click, or a drag the sidebar's
     * responsive cap stopped): nothing is committed, and the live width the
     * drag requested goes back to where it started.
     */
    onGroupsNavResizeCancel(): void {
        if (this.compact()) return;
        const width = this.sidebarWidthAtResizeStart;
        if (width !== null && width > 0) {
            this.sidebarWidthRequested.emit(width);
        }
        this.preservedContentWidth = 0;
        this.sidebarWidthAtResizeStart = null;
    }

    trackByChannel(_: number, channel: Channel): string {
        return channel?.id;
    }

    trackByGroupKey(_: number, group: FilteredGroupView): string {
        return group.key;
    }

    onChannelClick(channel: Channel): void {
        this.channelSelected.emit(channel);
    }

    onChannelActivate(channel: Channel): void {
        if (this.openOnDoubleClick()) {
            this.channelPlaybackRequested.emit(channel);
        }
    }

    onFavoriteToggle(channel: Channel, event: MouseEvent): void {
        this.favoriteToggled.emit({ channel, event });
    }

    onChannelContextMenu(channel: Channel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.channelContextMenu().open(event);
    }

    onHideChannelFromMenu(): void {
        const channel = this.contextMenuChannel();
        this.channelContextMenu().close();
        if (channel?.url && this.playlistId()) {
            void this.streamTestStore.hideChannels(this.playlistId()!, [channel.url]);
        }
    }

    onUnhideChannelFromMenu(): void {
        const channel = this.contextMenuChannel();
        this.channelContextMenu().close();
        if (channel?.url && this.playlistId()) {
            void this.streamTestStore.unhideChannels(this.playlistId()!, [channel.url]);
        }
    }

    openHiddenChannelsManager(): void {
        const playlistId = this.playlistId();
        if (!playlistId) {
            return;
        }
        const entries: HiddenChannelsDialogEntry[] = [];
        const seen = new Set<string>();
        for (const channels of Object.values(this.groupedChannels())) {
            for (const channel of channels) {
                if (
                    channel?.url &&
                    this.hiddenUrlSet().has(channel.url) &&
                    !seen.has(channel.url)
                ) {
                    seen.add(channel.url);
                    entries.push({
                        url: channel.url,
                        name: channel.name || channel.url,
                    });
                }
            }
        }
        this.dialog.open(HiddenChannelsDialogComponent, {
            data: { playlistId, channels: entries },
            ...dialogSize('md'),
        });
    }

    /** Whether the channel the context menu was opened for is hidden. */
    protected contextMenuTargetHidden(): boolean {
        const channel = this.contextMenuChannel();
        if (!channel?.url) {
            return false;
        }
        return this.hiddenUrlSet().has(channel.url);
    }

    openEpgMapping(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const channelKey = resolveChannelEpgLookupKey(channel);
        if (!channelKey) {
            return;
        }

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.name ?? channelKey,
        });
    }

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        ChannelDetailsDialogComponent.open(this.dialog, channel);
    }

    /**
     * Comparator for sorting groups - numeric groups first, then alphabetical
     */
    readonly groupsComparator = (
        a: KeyValue<string, Channel[]> | { key: string },
        b: KeyValue<string, Channel[]> | { key: string }
    ): number => {
        const numA = parseInt(a.key.replace(/\D/g, ''), 10);
        const numB = parseInt(b.key.replace(/\D/g, ''), 10);

        if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
            return numA - numB;
        }

        if (!Number.isNaN(numA) && Number.isNaN(numB)) {
            return -1;
        }

        if (Number.isNaN(numA) && !Number.isNaN(numB)) {
            return 1;
        }

        return a.key.localeCompare(b.key);
    };

    private emitSidebarWidthRequest(
        navWidth: number,
        emitter: OutputEmitterRef<number>
    ): void {
        const preservedContentWidth =
            this.preservedContentWidth ||
            this.measureContentPanelWidth(navWidth);
        const requestedWidth = Math.round(navWidth + preservedContentWidth);

        if (requestedWidth > 0) {
            emitter.emit(requestedWidth);
        }
    }

    private measureContentPanelWidth(currentNavWidth?: number): number {
        const contentPanel = this.hostEl.nativeElement.querySelector(
            '.groups-content-panel'
        );
        const measuredContentWidth = this.readWidth(contentPanel);
        if (measuredContentWidth > 0) {
            return measuredContentWidth;
        }

        const hostWidth = this.readWidth(this.hostEl.nativeElement);
        const totalWidth =
            hostWidth > 0 ? hostWidth : Math.max(0, this.sidebarWidth() ?? 0);
        const navPanel =
            this.hostEl.nativeElement.querySelector('.groups-nav-panel');
        const navWidth = currentNavWidth ?? this.readWidth(navPanel);

        if (totalWidth > 0 && navWidth > 0) {
            return Math.max(0, totalWidth - navWidth);
        }

        return 0;
    }

    /**
     * The part of the enclosing resizable sidebar's `width` that is neither
     * rail nor channel pane (its padding and border). A requested sidebar
     * width that left it out took that much from the rail on every commit
     * once the rail's responsive cap followed the sidebar.
     */
    private measureSidebarChrome(): number {
        const host: HTMLElement = this.hostEl.nativeElement;
        const sidebar =
            host.parentElement?.closest<HTMLElement>('.resizable-element');
        if (!sidebar) return 0;
        const sidebarWidth = parseFloat(getComputedStyle(sidebar).width);
        const hostWidth = this.readWidth(host);
        if (!Number.isFinite(sidebarWidth) || hostWidth <= 0) return 0;
        return Math.max(0, sidebarWidth - hostWidth);
    }

    private readWidth(element: Element | null): number {
        if (!element) {
            return 0;
        }

        const rectWidth = element.getBoundingClientRect().width;
        if (rectWidth > 0) {
            return rectWidth;
        }

        if (!(element instanceof HTMLElement)) {
            return 0;
        }

        if (element.offsetWidth > 0) {
            return element.offsetWidth;
        }

        const inlineWidth = Number.parseFloat(element.style.width);
        if (Number.isFinite(inlineWidth) && inlineWidth > 0) {
            return inlineWidth;
        }

        const computedWidth = Number.parseFloat(
            window.getComputedStyle(element).width
        );
        if (Number.isFinite(computedWidth) && computedWidth > 0) {
            return computedWidth;
        }

        return 0;
    }
}
