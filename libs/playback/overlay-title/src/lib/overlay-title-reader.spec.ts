import { agreeOnTitle } from './overlay-title-reader';

describe('agreeOnTitle', () => {
    it('accepts a read repeated on the required number of grabs', () => {
        expect(
            agreeOnTitle(['EXAMPLE OF THE VALLEY', 'EXAMPLE OF THE VALLEY', ''], 2),
        ).toBe('EXAMPLE OF THE VALLEY');
    });

    it('rejects unstable frames such as credits rolls', () => {
        expect(
            agreeOnTitle(
                ['ASSISTANT CHIEF GRIP', 'GAFFER BEST BOY', 'SOUND MIXER'],
                2,
            ),
        ).toBeNull();
    });

    it('rejects when fewer grabs agree than required', () => {
        expect(agreeOnTitle(['EXAMPLE TITLE', 'EXAMPLE TITLE X', 'OTHER'], 2)).toBeNull();
    });

    it('retries when the repeated candidate is missing words seen in another frame', () => {
        expect(
            agreeOnTitle(
                [
                    'THROUGH VALLEY',
                    'JOURNEY THROUGH THE VALLEY',
                    'THROUGH VALLEY',
                ],
                2
            )
        ).toBeNull();
    });

    it('keeps a stable complete title when another frame is incomplete', () => {
        expect(
            agreeOnTitle(
                [
                    'JOURNEY THROUGH THE VALLEY',
                    'THROUGH VALLEY',
                    'JOURNEY THROUGH THE VALLEY',
                ],
                2
            )
        ).toBe('JOURNEY THROUGH THE VALLEY');
    });

    it('ignores empty reads', () => {
        expect(agreeOnTitle(['', '', ''], 2)).toBeNull();
    });
});
