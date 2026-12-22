import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    inject,
    signal,
} from '@angular/core';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { StreamProbeService } from '@iptvnator/services';
import {
    Channel,
    VodSourceProbeResult,
    StreamTestingSettings,
    normalizeStreamTestingSettings,
} from '@iptvnator/shared/interfaces';
import {
    ExternalPlayerHeaderFallback,
    resolveExternalPlayerHttpHeaders,
} from '@iptvnator/m3u-state';
import { DialogShellComponent } from '../../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../../dialog-shell/dialog-shell.directives';

import { ChannelVisibilityService } from '../channel-visibility.service';

export interface GroupStreamTestData {
    playlistId?: string | null;
    maxStreams?: number;
    retest?: boolean;
    groupName: string;
    channels: Channel[];
    settings?: Partial<StreamTestingSettings>;
    playlistHeaders?: ExternalPlayerHeaderFallback | null;
}

@Component({
    selector: 'app-group-stream-test-dialog',
    templateUrl: './group-stream-test-dialog.component.html',
    styleUrl: './group-stream-test-dialog.component.scss',
    imports: [
        DialogShellComponent,
        DialogFooterDirective,
        MatDialogModule,
        MatButtonModule,
        MatTooltipModule,
        ScrollingModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupStreamTestDialogComponent {
    readonly data = inject<GroupStreamTestData>(MAT_DIALOG_DATA);
    private readonly probe = inject(StreamProbeService);
    private readonly ref = inject(MatDialogRef<GroupStreamTestDialogComponent>);
    readonly settings = normalizeStreamTestingSettings(this.data.settings);
    private readonly visibility = inject(ChannelVisibilityService);
    private readonly outcomes = new Map<Channel, 'ok' | 'fail'>();
    readonly limited = signal(false);
    private disposed = false;

    private nextIndex = 0;
    readonly stopped = signal(false);
    readonly running = signal(true);
    readonly counts = signal({ ok: 0, fail: 0, unknown: 0 });
    readonly checked = computed(() => {
        const counts = this.counts();
        return counts.ok + counts.fail + counts.unknown;
    });
    readonly rows = this.data.channels.map((channel) => ({
        channel,
        result: signal<VodSourceProbeResult>({ status: 'idle' }),
    }));

    readonly visibleFailures = computed(() => {
        const id = this.data.playlistId;
        if (!id || this.running()) return [];
        const passed = new Set<string>();
        const failed = new Map<string, Channel>();
        for (const { channel, result } of this.rows) {
            const url = this.visibility.key(channel);
            if (!url) continue;
            if (result().status === 'ok') passed.add(url);
            if (result().status === 'fail') failed.set(url, channel);
        }
        return [...failed.values()].filter(
            (channel) =>
                !passed.has(this.visibility.key(channel)) &&
                !this.visibility.hidden(id, channel)
        );
    });

    hideFailedNow(): void {
        const id = this.data.playlistId;
        if (id) this.visibility.hideFailedNow(id, this.visibleFailures());
    }

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            this.disposed = true;
            this.stop();
            this.commitResults();
        });
        void this.runBatch().catch(() => this.stop());
    }

    private request(channel: Channel) {
        const headers = resolveExternalPlayerHttpHeaders(
            channel,
            this.data.playlistHeaders
        );
        const requestHeaders = {
            userAgent: headers['user-agent'],
            referer: headers.referer,
            origin: headers.origin,
        };
        const fresh =
            this.probe.peek?.(
                channel.url,
                this.settings.method,
                requestHeaders,
                this.settings
            )?.status === 'fail' ||
            this.data.retest ||
            this.settings.hideFailed ||
            this.visibility.hidden(this.data.playlistId ?? null, channel);
        return {
            headers: requestHeaders,
            options: fresh
                ? { ...this.settings, cacheSeconds: 0 }
                : this.settings,
        };
    }

    private releaseBatch?: () => Promise<void>;
    private async runBatch(): Promise<void> {
        const bridge = window.electron;
        let id: string | undefined;
        try {
            const cached = this.rows.map(({ channel }) => {
                const { headers, options } = this.request(channel);
                return options.cacheSeconds
                    ? this.probe.peek?.(
                          channel.url,
                          this.settings.method,
                          headers,
                          options
                      )
                    : null;
            });
            if (
                cached.every((r) => r?.status === 'ok' || r?.status === 'fail')
            ) {
                cached.forEach((result, index) => {
                    if (!result) return;
                    this.rows[index].result.set(result);
                    const status = result.status === 'ok' ? 'ok' : 'fail';
                    this.counts.update((c) => ({
                        ...c,
                        [status]: c[status] + 1,
                    }));
                });
                return;
            }
            if (bridge?.beginChannelTest && bridge.endChannelTest) {
                const token = await bridge.beginChannelTest();
                id = token;
                let release: Promise<void> | undefined;
                this.releaseBatch = () =>
                    (release ??= Promise.resolve(
                        bridge.endChannelTest?.(token)
                    ).then(
                        () => undefined,
                        () => undefined
                    ));
            }
            if (this.stopped() || this.disposed || !this.rows.length) return;
            const maximum = this.data.maxStreams ?? 1;
            const available =
                id && bridge?.prepareChannelTest
                    ? await bridge.prepareChannelTest(id, maximum)
                    : maximum;
            if (this.stopped() || this.disposed) return;
            if (available <= 0) {
                this.limited.set(true);
                this.stop();
                return;
            }
            await Promise.all(
                Array.from(
                    {
                        length: Math.min(
                            this.settings.concurrency,
                            available,
                            this.rows.length
                        ),
                    },
                    () => this.worker()
                )
            );
        } finally {
            await this.releaseBatch?.();
            this.commitResults();
            if (!this.disposed) this.running.set(false);
        }
    }
    stop(): void {
        this.stopped.set(true);
        void this.releaseBatch?.();
    }
    close(): void {
        this.stop();
        this.ref.close();
    }
    statusKey(result: VodSourceProbeResult): string {
        if (result.status === 'idle') return 'CHANNELS.GROUP_TEST_PENDING';
        if (result.status === 'probing')
            return 'PORTALS.MULTI_SOURCE.PROBE_CHECKING';
        if (result.status === 'ok') return 'PORTALS.MULTI_SOURCE.PROBE_OK';
        if (result.status === 'fail') return 'PORTALS.MULTI_SOURCE.PROBE_FAIL';
        return 'CHANNELS.GROUP_TEST_UNKNOWN';
    }
    httpReason(status: number): string {
        switch (status) {
            case 400:
                return 'CHANNELS.HTTP_BAD_REQUEST';
            case 401:
                return 'CHANNELS.HTTP_LOGIN';
            case 403:
                return 'CHANNELS.HTTP_DENIED';
            case 404:
                return 'CHANNELS.HTTP_MISSING';
            case 405:
                return 'CHANNELS.HTTP_METHOD';
            case 407:
                return 'CHANNELS.HTTP_PROXY_LOGIN';
            case 408:
            case 504:
                return 'CHANNELS.PROBE_TIMEOUT';
            case 410:
                return 'CHANNELS.HTTP_GONE';
            case 416:
                return 'CHANNELS.HTTP_RANGE';
            case 429:
                return 'CHANNELS.HTTP_BUSY';
            case 451:
                return 'CHANNELS.HTTP_RESTRICTED';
            case 502:
                return 'CHANNELS.HTTP_GATEWAY';
            case 503:
                return 'CHANNELS.HTTP_UNAVAILABLE';
            default:
                return status >= 500
                    ? 'CHANNELS.HTTP_SERVER'
                    : 'CHANNELS.HTTP_REJECTED';
        }
    }

    private commitResults() {
        if (this.data.playlistId && this.outcomes.size) {
            this.visibility.apply(
                this.data.playlistId,
                this.outcomes,
                this.settings
            );
            this.outcomes.clear();
        }
    }

    private async worker(): Promise<void> {
        while (!this.stopped() && !this.disposed) {
            const row = this.rows[this.nextIndex++];
            if (!row) return;
            row.result.set({ status: 'probing' });
            const { headers, options } = this.request(row.channel);
            const check = async (): Promise<VodSourceProbeResult> => {
                try {
                    return await this.probe.probe(
                        row.channel.url,
                        this.settings.method,
                        headers,
                        options,
                        this.data.maxStreams ?? 1
                    );
                } catch {
                    return { status: 'unknown', reason: 'internal' };
                }
            };
            let result = await check();
            if (
                !this.stopped() &&
                !this.disposed &&
                result.status === 'unknown' &&
                !result.streamLimited &&
                !result.httpStatus &&
                ['timeout', 'dns', 'refused', 'reset', 'network'].includes(
                    result.reason ?? 'network'
                )
            ) {
                await new Promise<void>((resolve) => setTimeout(resolve, 500));
                if (this.disposed) return;
                if (!this.stopped()) result = await check();
            }
            if (this.disposed) return;
            // Treat proxy challenges as failures only for channel testing.
            if (result.httpStatus === 407) {
                result = { ...result, status: 'fail' };
            }
            if (result.streamLimited) {
                this.limited.set(true);
                this.stop();
            }
            if (
                !this.stopped() &&
                (result.status === 'ok' || result.status === 'fail')
            ) {
                this.outcomes.set(row.channel, result.status);
            }
            row.result.set(result);
            const status =
                result.status === 'ok' || result.status === 'fail'
                    ? result.status
                    : 'unknown';
            this.counts.update((counts) => ({
                ...counts,
                [status]: counts[status] + 1,
            }));
        }
    }
}
