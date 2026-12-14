export interface ScanAttemptResult<T> {
    readonly value?: T;
    readonly retryable: boolean;
}

export async function retryOverlayTitleRead<T>(
    read: (attempt: number) => Promise<ScanAttemptResult<T>>,
    signal: AbortSignal,
    maxAttempts = 3,
): Promise<T | undefined> {
    for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt += 1) {
        if (signal.aborted) return undefined;
        const result = await read(attempt);
        if (result.value !== undefined) return result.value;
        if (!result.retryable) return undefined;
    }
    return undefined;
}
