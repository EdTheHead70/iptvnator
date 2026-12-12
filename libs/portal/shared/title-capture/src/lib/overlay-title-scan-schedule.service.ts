import { waitForTitleCapture } from '@iptvnator/playback/overlay-title';
import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { titleCaptureTargetKey } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    RESOLVE_TITLE_CAPTURE,
    SCAN_SETTINGS_PROVIDER,
    TITLE_CAPTURE_SCHEDULER,
} from '@iptvnator/services/overlay-title-tokens';

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
export function localDayKey(date: Date): string {
    return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
}

/** Explicit capture list only; an empty list never opens streams. */
@Injectable({ providedIn: 'root' })
export class OverlayTitleScanScheduleService implements OnDestroy {
    private readonly zone = inject(NgZone);
    private readonly capabilities = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SCAN_SETTINGS_PROVIDER);
    private readonly resolve = inject(RESOLVE_TITLE_CAPTURE);
    private readonly lastScanDay = new Map<string, string>();
    private intervalId: ReturnType<typeof setInterval> | null = null;
    private readonly onVisible = () => {
        if (!document.hidden) void this.scan(false);
    };
    private generation = 0;
    readonly scanning = signal(false);
    private abort: AbortController | null = null;

    private readonly handle = inject(TITLE_CAPTURE_SCHEDULER);
    constructor() {
        this.handle.current = this;
    }
    ngOnDestroy(): void {
        this.stop();
        if (this.handle.current === this) this.handle.current = null;
    }
    start(): void {
        if (!this.capabilities.isElectron) return;
        this.zone.runOutsideAngular(() => {
            this.intervalId ??= setInterval(
                () => void this.scan(false),
                DAILY_INTERVAL_MS
            );
        });
        document.addEventListener('visibilitychange', this.onVisible);
        void this.scan(false);
    }
    stop(): void {
        this.stopScanPass();
        if (this.intervalId !== null) clearInterval(this.intervalId);
        this.intervalId = null;
        document.removeEventListener('visibilitychange', this.onVisible);
    }
    stopScanPass(): void {
        this.generation++;
        this.abort?.abort();
    }
    async runNow(): Promise<void> {
        await this.scan(true);
    }

    private async scan(force: boolean): Promise<void> {
        if (
            this.scanning() ||
            !this.capabilities.isElectron ||
            typeof window.electron?.scanOverlayTitles !== 'function' ||
            this.settings().epgEnabled === false ||
            (!force && !this.settings().enabled)
        )
            return;
        const generation = this.generation;
        const today = localDayKey(new Date());
        this.scanning.set(true);
        const abort = (this.abort = new AbortController());
        try {
            for (const target of this.settings().targets ?? []) {
                const key = titleCaptureTargetKey(target);
                const isCurrent = () =>
                    generation === this.generation &&
                    this.settings().epgEnabled !== false &&
                    (force || this.settings().enabled) &&
                    this.settings().targets?.some(
                        (entry) => titleCaptureTargetKey(entry) === key
                    );
                if (!isCurrent()) continue;
                if (!force && this.lastScanDay.get(key) === today) continue;
                try {
                    // Resolve one at a time: Stalker temporary links can expire in seconds.
                    const channel = await waitForTitleCapture(
                        this.resolve(target),
                        abort.signal
                    );
                    if (!isCurrent() || !channel) continue;
                    await waitForTitleCapture(
                        window.electron.scanOverlayTitles({
                            channels: [channel],
                            playlistId: target.playlistId,
                            profile: this.settings().profile,
                        }),
                        abort.signal
                    );
                    if (!isCurrent()) break;
                    this.lastScanDay.set(key, today);
                } catch {
                    // One removed/offline source must not prevent the rest of the list.
                }
            }
        } finally {
            this.scanning.set(false);
            this.abort = null;
        }
    }
}
