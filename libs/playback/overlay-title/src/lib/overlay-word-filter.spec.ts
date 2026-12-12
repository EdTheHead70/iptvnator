import {
    cleanTitleText,
    isTitleWord,
    selectTitleWords,
} from './overlay-word-filter';

const word = (text: string, confidence: number, y0: number, y1: number) => ({
    text,
    confidence,
    y0,
    y1,
});

describe('isTitleWord', () => {
    it.each([
        ['EXAMPLE', true],
        ['THE', true],
        ['EXAMPLE:', true],
        ['(EXAMPLE)', true],
        ['EXÉMPLE', true],
        ['&', true],
        ['STORY!', true],
        ['EXAMPLE/STORY', true],
        ['40-YEAR-OLD', true],
        ['2012', true],
        ["O'BRIEN", true],
        ['G00)', false],
        ['029)', false],
        ['——', false],
        ['', false],
    ])('classifies %s as %s', (text, expected) => {
        expect(isTitleWord(text)).toBe(expected);
    });
});

describe('selectTitleWords', () => {
    const options = { minHeightRatio: 0.5, minConfidence: 60 };

    it('keeps tall confident title words and drops the subscript year tag', () => {
        // Broadcast year tag: shorter box and lower confidence.
        const words = [
            word('EXAMPLE', 96, 100, 148),
            word('OF', 96, 100, 148),
            word('G00)', 39, 118, 152),
            word('THE', 96, 160, 208),
            word('VALLEY', 96, 160, 209),
        ];
        expect(selectTitleWords(words, options)).toEqual([
            'EXAMPLE',
            'OF',
            'THE',
            'VALLEY',
        ]);
    });

    it('keeps digit-bearing title words at full height', () => {
        const words = [
            word('2012', 95, 100, 148),
            word('EXTENDED', 95, 100, 148),
        ];
        expect(selectTitleWords(words, options)).toEqual(['2012', 'EXTENDED']);
    });

    it('drops confident words that are too short to be title text', () => {
        const words = [
            word('TITLE', 95, 100, 148),
            word('ee', 90, 130, 150),
        ];
        expect(selectTitleWords(words, options)).toEqual(['TITLE']);
    });

    it('rejects the whole candidate instead of removing uncertain title words', () => {
        expect(
            selectTitleWords(
                [
                    word('JOURNEY', 45, 100, 148),
                    word('THROUGH', 96, 100, 148),
                    word('THE', 50, 160, 208),
                    word('VALLEY', 96, 160, 208),
                ],
                options
            )
        ).toEqual([]);
    });

    it('preserves confidently read words with ordinary title punctuation', () => {
        expect(selectTitleWords([
            word('EXAMPLE:', 99, 0, 40), word('STORY!', 99, 0, 40),
        ], options)).toEqual(['EXAMPLE:', 'STORY!']);
    });

    it('does not turn a malformed confident title word into a shorter title', () => {
        expect(selectTitleWords([word('EXAMPLE(', 99, 0, 40), word('STORY', 99, 0, 40)], options)).toEqual([]);
    });

    it('returns nothing for an empty word list', () => {
        expect(selectTitleWords([], options)).toEqual([]);
    });
});

describe('cleanTitleText', () => {
    it('collapses noisy OCR text into title-like tokens', () => {
        expect(cleanTitleText('EXAMPLE OF 029) ’ | THE VALLEY')).toBe(
            'EXAMPLE OF THE VALLEY',
        );
    });

    it('keeps numeric and hyphenated words', () => {
        expect(cleanTitleText('THE 20-PART EXAMPLE 2012')).toBe(
            'THE 20-PART EXAMPLE 2012',
        );
    });

    it('returns empty for pure debris', () => {
        expect(cleanTitleText('—— ” ( )')).toBe('');
    });
});
