import { retryOverlayTitleRead } from './overlay-title-scan-policy';

describe('retryOverlayTitleRead', () => {
    it('retries unreadable frames and stops on the first title', async () => {
        const read = jest
            .fn()
            .mockImplementation((_attempt: number): Promise<{ value?: string; retryable: boolean }> =>
                Promise.resolve({ retryable: false }))
            .mockResolvedValueOnce({ retryable: true })
            .mockResolvedValueOnce({ value: 'Recovered title', retryable: false });
        await expect(retryOverlayTitleRead(read, new AbortController().signal)).resolves.toBe('Recovered title');
        expect(read).toHaveBeenCalledTimes(2);
    });
});
