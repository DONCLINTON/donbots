import { analyzeDigits, extractLastDigit } from '../digit-analyzer';

describe('Digit analyser', () => {
    it('extracts the final decimal digit using the requested precision', () => {
        expect(extractLastDigit('123.45', 2)).toBe(5);
        expect(extractLastDigit('123.40', 2)).toBe(0);
    });

    it('computes frequencies and parity from valid digits only', () => {
        const result = analyzeDigits([0, 1, 1, 2, 9, 12, -1]);
        expect(result.sampleSize).toBe(5);
        expect(result.frequencies[1].count).toBe(2);
        expect(result.evenCount).toBe(2);
        expect(result.oddCount).toBe(3);
        expect(result.lastDigit).toBe(9);
        expect(result.frequencies[1].confidenceLow).toBeLessThan(result.frequencies[1].percentage);
        expect(result.frequencies[1].confidenceHigh).toBeGreaterThan(result.frequencies[1].percentage);
        expect(Number.isFinite(result.frequencies[1].zScore)).toBe(true);
    });

    it('builds a 10 by 10 transition matrix', () => {
        const result = analyzeDigits([1, 2, 1, 2]);
        expect(result.transitionCounts[1][2]).toBe(2);
        expect(result.transitionCounts[2][1]).toBe(1);
    });
});
