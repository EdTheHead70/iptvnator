import { DatePipe } from '@angular/common';
import { EpgGuideViewState } from './epg-guide-view-state';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    signal,
    output,
    ElementRef,
    untracked,
} from '@angular/core';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import {
    EPG_GUIDE_LOAD_CHUNK,
    EpgGuideProgramsService,
} from './epg-guide-programs.service';
import { EPG_GUIDE_SOURCE, EpgGuideChannel } from './epg-guide-source';
import {
    collectShows,
    showKey,
    ShowAiring,
    groupTimes,
    ShowPeriod,
} from './epg-guide-shows';

@Component({
    selector: 'app-epg-guide-shows',
    imports: [TranslatePipe, DatePipe],
    templateUrl: './epg-guide-shows.component.html',
    styleUrl: './epg-guide-shows.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgGuideShowsComponent {
    readonly start = input.required<number>();
    readonly end = input.required<number>();
    readonly offset = input.required<number>();
    readonly now = input.required<number>();
    readonly locale = input.required<string>();
    readonly query = input('');
    readonly period = input<ShowPeriod>('all');
    readonly view = input.required<EpgGuideViewState>();
    readonly tune = output<EpgGuideChannel>();
    readonly details = output<{
        channel: EpgGuideChannel;
        block: TimelineRenderBlock;
    }>();
    readonly columns = ['title', 'time'] as const;
    readonly sort = signal<'title' | 'time'>('title');
    readonly descending = signal(false);
    readonly limit = signal(60);
    readonly expanded = signal<string | null>(null);
    private readonly source = inject(EPG_GUIDE_SOURCE);
    private readonly cache = inject(EpgGuideProgramsService);
    private readonly listings = signal<
        ReadonlyMap<string, readonly EpgProgram[]>
    >(new Map());
    readonly loading = signal(true);
    readonly failed = signal(false);
    readonly progress = signal('');
    readonly groups = computed(() =>
        !this.listings().size
            ? []
            : collectShows(
                  this.source.channels(),
                  this.listings(),
                  this.view().axis(),
                  this.offset(),
                  this.locale()
              )
    );
    readonly matches = computed(() => {
        const query = showKey(this.query());
        const period = this.period(),
            now = this.now();
        const groups = this.groups().filter((g) => g.key.includes(query));
        const results =
            period === 'all'
                ? groups
                : groups
                      .map((g) => ({
                          ...g,
                          airings: g.airings.filter((a) =>
                              period === 'live'
                                  ? a.start <= now && a.stop > now
                                  : a.start > now
                          ),
                      }))
                      .filter((g) => g.airings.length);
        if (this.sort() === 'time')
            results.sort((a, b) => a.airings[0].start - b.airings[0].start);
        return this.descending() ? results.reverse() : results;
    });
    readonly visible = computed(() =>
        this.matches()
            .slice(0, this.limit())
            .map((g) => ({ ...g, slots: groupTimes(g.airings, this.now()) }))
    );
    order(key: 'time' | 'title') {
        this.descending.set(this.sort() === key && !this.descending());
        this.sort.set(key);
    }
    open({ channel, program }: ShowAiring) {
        const catchUp = this.source.catchUp;
        const block = this.view()
            .blocksFor(
                this.listings().get(channel.id) ?? [],
                this.offset(),
                catchUp && ((p) => catchUp.canWatch(channel, p))
            )
            .find((item) => item.block.program === program);
        if (block) this.details.emit({ channel, block });
    }
    constructor() {
        const host = inject(ElementRef<HTMLElement>);
        effect(() => {
            this.query();
            this.period();
            this.start();
            this.sort();
            this.descending();
            this.source.channels();
            this.limit.set(60);
            this.expanded.set(null);
            host.nativeElement.scrollTop = 0;
        });
        effect((cleanup) => {
            const fromMs = epgProviderClockMs(this.start(), this.offset());
            const toMs = epgProviderClockMs(this.end(), this.offset());
            this.source.revision?.();
            const channels = this.source.channels();
            const controller = new AbortController();
            cleanup(() => controller.abort());
            this.loading.set(true);
            this.failed.set(false);
            this.listings.set(new Map());
            this.progress.set('');
            // Local XMLTV sources have a cheap, whole-scope coverage index.
            // Per-stream sources must not run a second full coverage scan.
            if (
                !this.source.deferredCoverage &&
                this.cache.coverageStatus() === 'loading'
            )
                return;
            const eligible = channels.filter(
                (c) =>
                    c.epgKey?.trim() &&
                    (this.source.deferredCoverage ||
                        this.cache.coverageStatus() === 'error' ||
                        this.cache.isCovered(c.id))
            );
            untracked(
                () =>
                    void this.load(
                        eligible,
                        fromMs,
                        toMs,
                        controller.signal,
                        new Set<string>()
                    )
            );
        });
    }

    private async load(
        channels: EpgGuideChannel[],
        fromMs: number,
        toMs: number,
        signal: AbortSignal,
        failures: Set<string>,
        refresh = false
    ) {
        const listings = new Map<string, readonly EpgProgram[]>(
            refresh ? this.listings() : undefined
        );
        const expires = this.source.programsExpireAt;
        const expiry = new Map<string, number>();
        const size = Math.max(
            1,
            Math.min(
                this.source.programBatchSize ?? EPG_GUIDE_LOAD_CHUNK,
                EPG_GUIDE_LOAD_CHUNK
            )
        );
        let published = performance.now();
        for (let i = 0; i < channels.length; i += size) {
            const batch = channels.slice(i, i + size);
            const pending = batch.filter((channel) => {
                if (refresh) return true;
                if (
                    this.cache.statusFor(channel.id) !== 'loaded' ||
                    (this.source.programsExpireAt?.(channel.id) ?? Infinity) <=
                        Date.now()
                )
                    return true;
                listings.set(channel.id, this.cache.programsFor(channel.id));
                return false;
            });
            if (pending.length) {
                try {
                    const rows = await this.source.loadPrograms({
                        channels: pending,
                        fromMs,
                        toMs,
                        signal,
                    });
                    if (signal.aborted) return;
                    for (const channel of pending) {
                        if (!rows.has(channel.id)) failures.add(channel.id);
                        else failures.delete(channel.id);
                    }
                    for (const [id, programs] of rows)
                        listings.set(id, programs);
                } catch {
                    if (signal.aborted) return;
                    for (const channel of pending) failures.add(channel.id);
                }
            }
            if (expires)
                for (const c of batch)
                    expiry.set(c.id, expires(c.id) ?? Date.now() + 60000);
            if (!refresh)
                this.progress.set(i + batch.length + ' / ' + channels.length);
            if (performance.now() - published > 750) {
                this.listings.set(new Map(listings));
                published = performance.now();
            }
        }
        this.failed.set(failures.size > 0);
        this.listings.set(listings);
        this.loading.set(false);
        if (refresh || !expires || !channels.length || signal.aborted) return;
        // Rotate through expired rows at the guide coverage budget of 12/min.
        // Provider batch size controls concurrency, not the refresh interval.
        const budget = 12;
        let cursor = 0;
        const tick = async () => {
            const due: EpgGuideChannel[] = [];
            for (
                let checked = 0;
                checked < channels.length && due.length < budget;
                checked++
            ) {
                const c = channels[cursor];
                cursor = (cursor + 1) % channels.length;
                if ((expiry.get(c.id) ?? Infinity) <= Date.now()) due.push(c);
            }
            if (due.length) {
                await this.load(due, fromMs, toMs, signal, failures, true);
                for (const c of due)
                    expiry.set(
                        c.id,
                        Math.max(expires(c.id) ?? 0, Date.now() + 60000)
                    );
            }
            if (!signal.aborted) timer = setTimeout(tick, 60000);
        };
        let timer = setTimeout(tick, 60000);
        signal.addEventListener('abort', () => clearTimeout(timer), {
            once: true,
        });
    }
}
