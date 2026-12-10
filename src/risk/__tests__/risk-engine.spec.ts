import { applySettledTrade, createRiskSnapshot, evaluatePurchase, recordPurchase } from '../risk-engine';
import { RiskPolicy } from '../risk.types';

const policy: RiskPolicy = {
    maxStake: 2,
    maxOpenExposure: 5,
    maxSessionLoss: 10,
    maxDailyLoss: 20,
    maxConsecutiveLosses: 3,
    maxTradesPerSession: 10,
    cooldownMs: 1000,
};

describe('DON Risk Engine', () => {
    it('allows a purchase within configured limits', () => {
        const state = createRiskSnapshot('VRTC123', 'demo', 1000);
        expect(evaluatePurchase({ accountId: 'VRTC123', mode: 'demo', stake: 1, now: 1000 }, state, policy))
            .toEqual({ allowed: true, reason: 'within_limits' });
    });

    it('rejects account or mode mismatches', () => {
        const state = createRiskSnapshot('CR123', 'real', 1000);
        expect(evaluatePurchase({ accountId: 'VRTC123', mode: 'demo', stake: 1 }, state, policy))
            .toMatchObject({ allowed: false, code: 'ACCOUNT_MISMATCH' });
    });

    it('rejects invalid and excessive stakes', () => {
        const state = createRiskSnapshot('CR123', 'real');
        expect(evaluatePurchase({ accountId: 'CR123', mode: 'real', stake: 0 }, state, policy))
            .toMatchObject({ allowed: false, code: 'INVALID_STAKE' });
        expect(evaluatePurchase({ accountId: 'CR123', mode: 'real', stake: 3 }, state, policy))
            .toMatchObject({ allowed: false, code: 'MAX_STAKE' });
    });

    it('blocks trades after the session loss limit', () => {
        const state = { ...createRiskSnapshot('CR123', 'real'), sessionProfit: -10 };
        expect(evaluatePurchase({ accountId: 'CR123', mode: 'real', stake: 1 }, state, policy))
            .toMatchObject({ allowed: false, code: 'SESSION_LOSS' });
    });

    it('rejects a stake that could push the session beyond its loss budget', () => {
        const state = { ...createRiskSnapshot('CR123', 'real'), sessionProfit: -9.25 };
        expect(evaluatePurchase({ accountId: 'CR123', mode: 'real', stake: 1, now: 1000 }, state, policy))
            .toMatchObject({ allowed: false, code: 'SESSION_LOSS' });
    });

    it('tracks exposure and applies settled P/L', () => {
        const state = recordPurchase(createRiskSnapshot('CR123', 'real'), 1, 2000);
        const settled = applySettledTrade(state, -1, 1);
        expect(settled.openExposure).toBe(0);
        expect(settled.sessionProfit).toBe(-1);
        expect(settled.consecutiveLosses).toBe(1);
    });

    it('enforces cooldown', () => {
        const state = { ...createRiskSnapshot('CR123', 'real'), lastPurchaseAt: 1000 };
        expect(evaluatePurchase({ accountId: 'CR123', mode: 'real', stake: 1, now: 1500 }, state, policy))
            .toMatchObject({ allowed: false, code: 'COOLDOWN' });
    });
});
