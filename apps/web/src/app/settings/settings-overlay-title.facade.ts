import { computed, effect, inject, Injectable, signal } from '@angular/core';
import type { OverlayTitleScanProgress } from '@iptvnator/shared/interfaces';
import type { OverlayTitleProfile } from '@iptvnator/playback/overlay-title';
import type { OverlayTitleScanChannel } from '@iptvnator/shared/interfaces';
import { SettingsStore } from '../services/settings-store.service';
import {
    titleCaptureTargetKey,
    type TitleCaptureTarget,
} from '@iptvnator/shared/interfaces';
import {
    RESOLVE_TITLE_CAPTURE,
    TITLE_CAPTURE_SCHEDULER,
} from '@iptvnator/services/overlay-title-tokens';
import { TitleCaptureListService } from '@iptvnator/services/title-capture-list';

/**
 * Renderer-side state for the on-screen title scan settings section.
 * Forwards commands to the Electron bridge and mirrors scan progress;
 * the scan itself runs in the main process.
 */
@Injectable()
export class SettingsOverlayTitleFacade {
    private readonly settingsStore = inject(SettingsStore);
    private readonly schedulerHandle = inject(TITLE_CAPTURE_SCHEDULER);
    private get scheduler() {
        return this.schedulerHandle.current;
    }
    private readonly resolve = inject(RESOLVE_TITLE_CAPTURE);
    private readonly captureList = inject(TitleCaptureListService);
    readonly captureTargets = computed(
        () => this.settingsStore.getSettings().overlayTitleCaptureTargets ?? []
    );
    readonly selectedCaptureKey = signal<string | null>(null);
    private sampleGeneration = 0;
    private previewOperation = 0;

    /** First channel without EPG data, used for preview and test reads. */
    readonly sampleChannel = signal<OverlayTitleScanChannel | null>(null);

    readonly enabled = signal(false);
    readonly scanning = signal(false);
    readonly progress = signal<OverlayTitleScanProgress | null>(null);
    readonly scanLog = signal<readonly string[]>([]);
    readonly previewUrl = signal<string | null>(null);
    readonly loadingPreview = signal(false);
    readonly captureFailed = signal(false);
    readonly reading = signal(false);
    readonly readFailed = signal(false);
    readonly readResult = signal<string | null>(null);
    /** The crop profile persisted by a previous configurator session. */
    readonly savedProfile = signal<OverlayTitleProfile | null>(null);

    private manualScanRunning = false;
    private progressUnsubscribe: (() => void) | null = null;

    constructor() {
        effect(() => {
            const running = this.scheduler?.scanning?.();
            if (running !== undefined)
                this.scanning.set(running || this.manualScanRunning);
        });
    }

    async init(): Promise<void> {
        this.enabled.set(
            this.settingsStore.getSettings().overlayTitleScanEnabled === true
        );
        this.savedProfile.set(
            (this.settingsStore.getSettings().overlayTitleProfile as
                OverlayTitleProfile | undefined) ?? null
        );
        const subscribe = window.electron?.onOverlayTitleScanProgress;
        this.progressUnsubscribe ??=
            typeof subscribe === 'function'
                ? subscribe.call(window.electron, (progress) => {
                      this.progress.set(progress);
                      this.appendScanLog(progress);
                      this.scanning.set(
                          this.manualScanRunning ||
                              (this.scheduler?.scanning?.() ?? false) ||
                              !progress.done
                      );
                  })
                : null;
    }

    async selectCaptureTarget(target: TitleCaptureTarget): Promise<void> {
        this.selectedCaptureKey.set(titleCaptureTargetKey(target));
        await this.refreshSampleChannel();
    }

    async removeCaptureTarget(target: TitleCaptureTarget): Promise<void> {
        await this.captureList.setSelected(target, false);
        await this.refreshSampleChannel();
    }

    /** Resolve fresh playback coordinates for the chosen preview channel. */
    async refreshSampleChannel(): Promise<void> {
        const generation = ++this.sampleGeneration;
        ++this.previewOperation;
        this.loadingPreview.set(false);
        this.reading.set(false);
        this.readFailed.set(false);
        const target =
            this.captureTargets().find(
                (entry) =>
                    titleCaptureTargetKey(entry) === this.selectedCaptureKey()
            ) ?? this.captureTargets()[0];
        this.sampleChannel.set(null);
        this.previewUrl.set(null);
        this.readResult.set(null);
        this.captureFailed.set(false);
        this.selectedCaptureKey.set(
            target ? titleCaptureTargetKey(target) : null
        );
        if (!target) return;
        const channel = await this.resolve(target).catch(() => null);
        if (generation === this.sampleGeneration)
            this.sampleChannel.set(channel);
    }

    async toggle(enabled: boolean): Promise<void> {
        if (!enabled) {
            // Disabling stops the running operation: it would keep opening
            // streams and writing guide data for a feature that is now off.
            this.cancel();
        }
        this.enabled.set(enabled);
        await this.settingsStore.updateSettings({
            overlayTitleScanEnabled: enabled,
        });
    }

    async scanNow(): Promise<void> {
        if (this.scanning()) return;
        this.scanLog.set(['Scan started.']);
        this.manualScanRunning = true;
        this.scanning.set(true);
        try {
            await this.scheduler?.runNow();
        } finally {
            this.manualScanRunning = false;
            this.scanning.set(false);
        }
    }

    private appendScanLog(progress: OverlayTitleScanProgress): void {
        const detail = progress.currentTitle
            ? ` — ${progress.currentTitle}`
            : progress.failed > 0
              ? ' — stream failed'
              : progress.unreadable > 0
                ? ' — no readable title'
                : '';
        const line = progress.done
            ? progress.cancelled
                ? `Scan cancelled after ${progress.scanned}/${progress.total}.`
                : `Scan complete: ${progress.detected} detected, ${progress.unreadable} unreadable, ${progress.failed} failed.`
            : `Scanned ${progress.scanned}/${progress.total}${detail}`;
        this.scanLog.update((entries) => [...entries.slice(-199), line]);
    }

    /**
     * Drops the persistent progress listener. The facade is provided by the
     * settings component; without this, every settings visit would register
     * another listener that keeps the destroyed facade alive.
     */
    dispose(): void {
        ++this.sampleGeneration;
        ++this.previewOperation;
        this.progressUnsubscribe?.();
        this.progressUnsubscribe = null;
    }

    async cancel(): Promise<void> {
        // Stop the multi-playlist pass too, not only the current channel.
        this.scheduler?.stopScanPass();
        this.manualScanRunning = false;
        this.scanning.set(false);
        const cancel = window.electron?.cancelOverlayTitleScan;
        if (typeof cancel === 'function') {
            await cancel.call(window.electron);
        }
    }

    /** Persists the configurator's profile with the renderer settings. */
    async saveProfile(profile: OverlayTitleProfile): Promise<void> {
        await this.settingsStore.updateSettings({
            overlayTitleProfile: JSON.parse(JSON.stringify(profile)),
        });
        // Reopening the configurator during this visit must start from the
        // crop just saved, not the value captured at init.
        this.savedProfile.set(profile);
    }

    /** Snapshot the selected identity; never reuse an expiring playback URL. */
    private async resolvePreviewChannel(
        operation: number
    ): Promise<OverlayTitleScanChannel | null> {
        const target = this.captureTargets().find(
            (entry) =>
                titleCaptureTargetKey(entry) === this.selectedCaptureKey()
        );
        if (!target) return null;
        const channel = await this.resolve(target).catch(() => null);
        if (
            operation !== this.previewOperation ||
            this.selectedCaptureKey() !== titleCaptureTargetKey(target)
        )
            return null;
        this.sampleChannel.set(channel);
        return channel;
    }

    async grabPreview(): Promise<void> {
        const preview = window.electron?.previewOverlayTitleFrame;
        if (typeof preview !== 'function') return;
        const operation = ++this.previewOperation;
        this.loadingPreview.set(true);
        this.previewUrl.set(null);
        this.captureFailed.set(false);
        try {
            const channel = await this.resolvePreviewChannel(operation);
            if (!channel) {
                if (operation === this.previewOperation)
                    this.captureFailed.set(true);
                return;
            }
            const frame = await preview.call(window.electron, { channel });
            if (operation === this.previewOperation) {
                if (
                    typeof frame?.image === 'string' &&
                    frame.image.startsWith('data:image/png;base64,') &&
                    frame.width > 0 &&
                    frame.height > 0
                )
                    this.previewUrl.set(frame.image);
                else this.captureFailed.set(true);
            }
        } catch {
            if (operation === this.previewOperation)
                this.captureFailed.set(true);
        } finally {
            if (operation === this.previewOperation)
                this.loadingPreview.set(false);
        }
    }

    async testRead(profile: OverlayTitleProfile): Promise<void> {
        const testRead = window.electron?.testReadOverlayTitle;
        if (typeof testRead !== 'function') return;
        const operation = ++this.previewOperation;
        this.reading.set(true);
        this.readResult.set(null);
        this.readFailed.set(false);
        this.captureFailed.set(false);
        try {
            const channel = await this.resolvePreviewChannel(operation);
            if (!channel) {
                if (operation === this.previewOperation)
                    this.readFailed.set(true);
                return;
            }
            const result = await testRead.call(window.electron, {
                channel,
                profile,
            });
            if (operation === this.previewOperation) {
                if (
                    result &&
                    (typeof result.title === 'string' || result.title === null)
                )
                    this.readResult.set(result.title ?? '');
                else this.readFailed.set(true);
            }
        } catch {
            if (operation === this.previewOperation)
                this.readFailed.set(true);
        } finally {
            if (operation === this.previewOperation) this.reading.set(false);
        }
    }
}
