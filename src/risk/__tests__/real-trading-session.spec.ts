import {
    assertRealTradingSessionUnlocked,
    isRealTradingSessionUnlocked,
    lockRealTradingSession,
    unlockRealTradingSession,
} from '../real-trading-session';

describe('real trading session lock', () => {
    beforeEach(() => lockRealTradingSession());

    it('starts locked and requires an account-specific unlock', () => {
        expect(isRealTradingSessionUnlocked('CR123')).toBe(false);
        unlockRealTradingSession('CR123');
        expect(isRealTradingSessionUnlocked('CR123')).toBe(true);
        expect(isRealTradingSessionUnlocked('CR456')).toBe(false);
    });

    it('throws at the execution boundary while locked', () => {
        expect(() => assertRealTradingSessionUnlocked('CR123')).toThrow();
        unlockRealTradingSession('CR123');
        expect(() => assertRealTradingSessionUnlocked('CR123')).not.toThrow();
    });

    it('revokes the prior account unlock when a different account reaches execution', () => {
        unlockRealTradingSession('CR123');
        expect(() => assertRealTradingSessionUnlocked('CR456')).toThrow();
        expect(() => assertRealTradingSessionUnlocked('CR123')).toThrow();
    });

    it('can be immediately relocked', () => {
        unlockRealTradingSession('CR123');
        lockRealTradingSession();
        expect(isRealTradingSessionUnlocked('CR123')).toBe(false);
    });
});
