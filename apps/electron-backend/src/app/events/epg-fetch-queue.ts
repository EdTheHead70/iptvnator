/** One import owns the SQLite writer slot through its worker's shutdown. */
export class EpgFetchQueue {
    private tail: Promise<void> | undefined;

    run(operation: () => Promise<void>, signal?: AbortSignal): Promise<void> {
        if (signal?.aborted) return Promise.reject(signal.reason);
        // Start an idle queue immediately. Only admission waits here; callers
        // authorize local files first and retain their own generation fence.
        const previous = this.tail;
        let onAbort: (() => void) | undefined;
        const result = previous
            ? previous.then(() => {
                  if (onAbort) signal?.removeEventListener('abort', onAbort);
                  signal?.throwIfAborted();
                  return operation();
              })
            : operation();
        const tail = result.then(
            () => undefined,
            () => undefined
        );
        this.tail = tail;
        void tail.then(() => {
            if (this.tail === tail) this.tail = undefined;
        });
        // Keep the queue tail behind the active writer even when this
        // caller stops waiting. Once admitted, finish the atomic transaction.
        if (previous && signal) {
            const cancelled = new Promise<never>((_, reject) => {
                onAbort = () => reject(signal.reason);
                signal.addEventListener('abort', onAbort, { once: true });
            });
            return Promise.race([result, cancelled]);
        }
        return result;
    }
}
