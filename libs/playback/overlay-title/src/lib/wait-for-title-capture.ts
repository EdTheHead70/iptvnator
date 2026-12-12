/** Stop waiting immediately on cancellation; late completion cannot publish a result. */
export function waitForTitleCapture<T>(
    operation: Promise<T>,
    signal: AbortSignal
): Promise<T | null> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (action: () => void) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', abort);
            action();
        };
        const abort = () => finish(() => resolve(null));
        signal.addEventListener('abort', abort, { once: true });
        operation.then(
            (value) => finish(() => resolve(value)),
            (error) => finish(() => reject(error))
        );
        if (signal.aborted) abort();
    });
}
