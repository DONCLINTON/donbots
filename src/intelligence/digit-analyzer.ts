export type DigitFrequency = {
    digit: number;
    count: number;
    percentage: number;
    expectedCount: number;
    deviation: number;
    zScore: number;
    confidenceLow: number;
    confidenceHigh: number;
    baselineInsideConfidenceInterval: boolean;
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

const wilsonInterval = (count: number, sampleSize: number, z = 1.96): [number, number] => {
    if (!sampleSize) return [0, 0];
    const proportion = count / sampleSize;
    const zSquared = z * z;
    const denominator = 1 + zSquared / sampleSize;
    const center = (proportion + zSquared / (2 * sampleSize)) / denominator;
    const margin = (z * Math.sqrt((proportion * (1 - proportion)) / sampleSize + zSquared / (4 * sampleSize * sampleSize))) / denominator;
    return [Math.max(0, center - margin) * 100, Math.min(1, center + margin) * 100];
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
    const frequencies = counts.map((count, digit) => {
        const percentage = sampleSize ? (count / sampleSize) * 100 : 0;
        const [confidenceLow, confidenceHigh] = wilsonInterval(count, sampleSize);
        const baseline = sampleSize ? 10 : 0;
        const standardError = sampleSize ? Math.sqrt(0.1 * 0.9 / sampleSize) : 0;
        return {
            digit,
            count,
            percentage,
            expectedCount,
            deviation: count - expectedCount,
            zScore: standardError ? (count / sampleSize - 0.1) / standardError : 0,
            confidenceLow,
            confidenceHigh,
            baselineInsideConfidenceInterval: sampleSize > 0 && baseline >= confidenceLow && baseline <= confidenceHigh,
        };
    });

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
