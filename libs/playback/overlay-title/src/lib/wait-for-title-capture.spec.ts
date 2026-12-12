import { waitForTitleCapture } from './wait-for-title-capture';
describe('waitForTitleCapture', () => {
    it('resolves immediately on abort even if the operation never finishes', async () => {
        const abort = new AbortController();
        const wait = waitForTitleCapture(
            new Promise(() => undefined),
            abort.signal
        );
        abort.abort();
        await expect(wait).resolves.toBeNull();
    });
    it('consumes a late rejection after cancellation', async () => {
        const abort = new AbortController();
        let fail!: (error: Error) => void;
        const wait = waitForTitleCapture(
            new Promise((_, reject) => {
                fail = reject;
            }),
            abort.signal
        );
        abort.abort();
        await expect(wait).resolves.toBeNull();
        fail(new Error('synthetic late failure'));
        await Promise.resolve();
    });
});
