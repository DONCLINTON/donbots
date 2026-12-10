export type DigitFrequency = {
    digit: number;
    count: number;
    percentage: number;
    expectedCount: number;
    deviation: number;
};

export type DigitAnalysis = {
    sampleSize: number;
    frequencies: DigitFrequency[];
    evenCount: number;
    oddCount: number;
    overFourCount: number;
    underFiveCount: number;
    lastDigit: number | null;
    transitionCounts: number[][];
};

export const extractLastDigit = (quote: string | number, pipSize = 0): number | null => {
    const value = String(quote);
    const decimals = Math.max(0, Math.min(10, Math.trunc(pipSize)));
    const normalized = decimals > 0 ? Number(value).toFixed(decimals) : value;
    const digits = normalized.replace(/[^0-9]/g, '');
    return digits.length ? Number(digits[digits.length - 1]) : null;
};

export const analyzeDigits = (digits: number[]): DigitAnalysis => {
    const valid = digits.filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    const counts = Array.from({ length: 10 }, () => 0);
    const transitions = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 0));

    valid.forEach((digit, index) => {
        counts[digit] += 1;
        if (index > 0) transitions[valid[index - 1]][digit] += 1;
    });

    const sampleSize = valid.length;
    const expectedCount = sampleSize / 10;
    const frequencies = counts.map((count, digit) => ({
        digit,
        count,
        percentage: sampleSize ? (count / sampleSize) * 100 : 0,
        expectedCount,
        deviation: count - expectedCount,
    }));

    return {
        sampleSize,
        frequencies,
        evenCount: counts[0] + counts[2] + counts[4] + counts[6] + counts[8],
        oddCount: counts[1] + counts[3] + counts[5] + counts[7] + counts[9],
        overFourCount: counts[5] + counts[6] + counts[7] + counts[8] + counts[9],
        underFiveCount: counts[0] + counts[1] + counts[2] + counts[3] + counts[4],
        lastDigit: valid.length ? valid[valid.length - 1] : null,
        transitionCounts: transitions,
    };
};
