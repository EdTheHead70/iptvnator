import type { CapturedFrame } from './overlay-capture-window';

export type PlayingFrame = () => Promise<CapturedFrame | undefined>;
type Playback = { url: string; frame?: PlayingFrame };

export const streamLimitMessage =
    'Stream limit reached. Stop playback or wait for a free connection.';

/** One capture job at a time. Playback always has priority over a new connection. */
export class OverlayStreamBudget {
    private readonly sessions = new Map<string, Playback>();
    private job?: {
        limit: number;
        controller: AbortController;
        reuse?: PlayingFrame;
    };

    playback(id: string, active?: Playback) {
        if (active) this.sessions.set(id, active);
        else this.sessions.delete(id);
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
        if (!reuse && this.sessions.size >= maximum)
            throw new Error(streamLimitMessage);
        this.job = { limit: maximum, controller, reuse };
        try {
            return await work();
        } finally {
            this.job = undefined;
        }
    }
}

// Main and deferred player events are separate esbuild bundles in the same process.
const host = globalThis as typeof globalThis & {
    iptvOverlayBudget?: OverlayStreamBudget;
};
export const streamBudget = (host.iptvOverlayBudget ??=
    new OverlayStreamBudget());
