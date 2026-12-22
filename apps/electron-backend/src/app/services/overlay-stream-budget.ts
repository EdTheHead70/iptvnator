import type { CapturedFrame } from './overlay-capture-window';

export type PlayingFrame = () => Promise<CapturedFrame | undefined>;
type Playback = { url: string; frame?: PlayingFrame; recording?: boolean };

export const streamLimitMessage =
    'Stream limit reached. Stop playback or wait for a free connection.';

/** One capture job at a time. Playback always has priority over a new connection. */
export class OverlayStreamBudget {
    private readonly probes = new Map<AbortController, number>();
    private readonly waiting = new Set<() => void>();

    private readonly tests = new Set<string>();
    private readonly drained = new Set<() => void>();

    get testing() {
        return this.tests.size > 0 || this.probes.size > 0;
    }

    async beginTest(id: string) {
        this.tests.add(id);
        if (!this.job) return;
        const done = new Promise<void>((resolve) => this.drained.add(resolve));
        this.job.controller.abort(new Error('Channel testing started.'));
        await done;
    }

    endTest(id: string) {
        this.tests.delete(id);
    }

    // Providers may keep counting a connection briefly after local teardown.
    private readyAt = 0;

    private async availableAfterRelease(id: string, limit: number) {
        while (this.tests.has(id)) {
            const remaining = this.readyAt - performance.now();
            if (remaining <= 0) return Math.max(0, limit - this.sessions.size);
            await new Promise<void>((resolve) =>
                setTimeout(resolve, Math.ceil(remaining))
            );
        }
        return 0;
    }

    private readonly releases = new Set<() => void>();

    /** Use spare capacity first. Never interrupt recording to run a test. */
    async prepareTest(
        id: string,
        maximum: number,
        stop: (sessionId: string) => void
    ) {
        const limit =
            Number.isSafeInteger(maximum) && maximum > 0 ? maximum : 1;
        if (!this.tests.has(id)) return 0;
        if (this.sessions.size < limit)
            return this.availableAfterRelease(id, limit);
        const required = this.sessions.size - limit + 1;
        const candidates = [...this.sessions]
            .reverse()
            .filter(([, session]) => !session.recording);
        if (candidates.length < required) return 0;
        for (const [sessionId] of candidates.slice(0, required)) {
            if (!this.tests.has(id)) return 0;
            if (this.sessions.size < limit) break;
            stop(sessionId);
            if (!(await this.waitForRelease(sessionId))) return 0;
        }
        return this.availableAfterRelease(id, limit);
    }

    private waitForRelease(sessionId: string) {
        if (!this.sessions.has(sessionId)) return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
            const finish = (ok: boolean) => {
                clearTimeout(timer);
                this.releases.delete(check);
                resolve(ok);
            };
            const check = () => {
                if (!this.sessions.has(sessionId)) finish(true);
            };
            const timer = setTimeout(() => finish(false), 5000);
            this.releases.add(check);
        });
    }

    async waitForScanSlot(sessionId: string, signal: AbortSignal) {
        if (!(await this.waitForRelease(sessionId)))
            throw new Error(streamLimitMessage);
        signal.throwIfAborted();
        // The provider may count the old stream briefly after MPV disposes it.
        const remaining = this.readyAt - performance.now();
        if (remaining > 0)
            await new Promise<void>((resolve) =>
                setTimeout(resolve, Math.ceil(remaining))
            );
        signal.throwIfAborted();
    }

    private get occupied() {
        return this.sessions.size + (this.job && !this.job.reuse ? 1 : 0);
    }

    // Group tests run in bounded batches. Queue behind another probe, but
    // never open a new connection at the expense of playback or capture.
    async probe<T>(
        maximum: number,
        work: (signal: AbortSignal) => Promise<T>
    ): Promise<T | undefined> {
        if (this.job) return;
        const limit =
            Number.isSafeInteger(maximum) && maximum > 0 ? maximum : 1;
        while (this.occupied + this.probes.size >= limit) {
            if (this.occupied >= limit) return;
            await new Promise<void>((resolve) => this.waiting.add(resolve));
        }
        const controller = new AbortController();
        this.probes.set(controller, limit);
        try {
            const result = await work(controller.signal);
            return controller.signal.aborted ? undefined : result;
        } finally {
            this.probes.delete(controller);
            for (const wake of this.waiting) wake();
            this.waiting.clear();
        }
    }

    private readonly sessions = new Map<string, Playback>();
    private job?: {
        limit: number;
        controller: AbortController;
        reuse?: PlayingFrame;
    };

    playback(id: string, active?: Playback) {
        if (active) this.sessions.set(id, active);
        else {
            if (this.sessions.delete(id))
                this.readyAt = performance.now() + 2000;
            for (const check of this.releases) check();
        }
        let reserved = this.sessions.size;
        for (const [controller, limit] of this.probes) {
            if (controller.signal.aborted) continue;
            if (reserved >= limit) controller.abort();
            else reserved++;
        }
        const job = this.job;
        if (!job) return;
        const lostFrame =
            job.reuse &&
            ![...this.sessions.values()].some((p) => p.frame === job.reuse);
        if (lostFrame || (!job.reuse && this.sessions.size >= job.limit)) {
            job.controller.abort(new Error(streamLimitMessage));
        }
    }

    get reuse() {
        return this.job?.reuse;
    }
    get signal() {
        return this.job?.controller.signal;
    }

    async run<T>(
        limit: unknown,
        singleUrl: string | undefined,
        controller: AbortController,
        work: () => Promise<T>
    ): Promise<T> {
        if (this.testing) throw new Error('Channel testing is in progress.');
        if (this.job) throw new Error('Another title capture is running.');
        const maximum =
            typeof limit === 'number' &&
            Number.isSafeInteger(limit) &&
            limit > 0
                ? limit
                : 1;
        const reuse = singleUrl
            ? [...this.sessions.values()].find(
                  (p) => p.url === singleUrl && p.frame
              )?.frame
            : undefined;
        if (!reuse && this.sessions.size + this.probes.size >= maximum)
            throw new Error(streamLimitMessage);
        this.job = { limit: maximum, controller, reuse };
        try {
            return await work();
        } finally {
            if (controller.signal.aborted && !reuse)
                this.readyAt = performance.now() + 2000;
            this.job = undefined;
            for (const done of this.drained) done();
            this.drained.clear();
        }
    }
}

// Main and deferred player events are separate esbuild bundles in the same process.
const host = globalThis as typeof globalThis & {
    iptvOverlayBudget?: OverlayStreamBudget;
};
export const streamBudget = (host.iptvOverlayBudget ??=
    new OverlayStreamBudget());
