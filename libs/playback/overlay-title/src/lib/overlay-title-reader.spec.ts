import { agreeOnTitle } from './overlay-title-reader';

describe('agreeOnTitle', () => {
    it('accepts a read repeated on the required number of grabs', () => {
        expect(
            agreeOnTitle(['HEART OF THE BEAST', 'HEART OF THE BEAST', ''], 2),
        ).toBe('HEART OF THE BEAST');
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
        expect(agreeOnTitle(['CLAYFACE', 'CLAYFACE X', 'OTHER'], 2)).toBeNull();
    });

    it('ignores empty reads', () => {
        expect(agreeOnTitle(['', '', ''], 2)).toBeNull();
    });
});
