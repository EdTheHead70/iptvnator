export interface ScanAttemptResult<T> {
    readonly value?: T;
    readonly retryable: boolean;
}

export async function retryOverlayTitleRead<T>(
    read: (attempt: number) => Promise<ScanAttemptResult<T>>,
    signal: AbortSignal,
    maxAttempts = 4,
    retryDelayMs = 500,
): Promise<T | undefined> {
    for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt += 1) {
        if (signal.aborted) return undefined;
        if (attempt > 1) {
            await new Promise<void>((resolve) =>
                setTimeout(resolve, Math.min(2_000, retryDelayMs * (attempt - 1)))
            );
            if (signal.aborted) return undefined;
        }
        const result = await read(attempt);
        if (result.value !== undefined) return result.value;
        if (!result.retryable) return undefined;
    }
    return undefined;
}
