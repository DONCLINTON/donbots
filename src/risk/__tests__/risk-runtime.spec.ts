import { authorizeAndReservePurchase, getRiskDashboard, recordRiskSettlement, saveRiskPolicy, haltRiskSession, resumeRiskSession, resetRiskSession, releaseRejectedPurchase, reconcileRiskExposure, isRiskSessionReconciled, clearRiskSessionStorage } from '../risk-runtime';
import { lockRealTradingSession, unlockRealTradingSession } from '../real-trading-session';

describe('DONBOTS risk runtime gateway', () => {
    beforeEach(() => {
        lockRealTradingSession();
        clearRiskSessionStorage();
        sessionStorage.clear();
        localStorage.clear();
    });

    it('reserves exposure and increments trade count before execution', () => {
        const next = authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000);
        expect(next.openExposure).toBe(0.5);
        expect(next.tradesThisSession).toBe(1);
    });

    it('blocks a real purchase until the active account is unlocked', () => {
        expect(() => authorizeAndReservePurchase('CR100', 'real', 0.5, 1000)).toThrow(/Real trading is locked/);
        unlockRealTradingSession('CR100');
        expect(() => authorizeAndReservePurchase('CR100', 'real', 0.5, 1000)).toThrow(/reconciliation required/i);
        reconcileRiskExposure('CR100', 'real', []);
        expect(() => authorizeAndReservePurchase('CR100', 'real', 0.5, 1000)).not.toThrow();
    });

    it('enforces account-specific saved risk policy', () => {
        saveRiskPolicy('VRTC100', 'demo', {
            maxStake: 0.25, maxOpenExposure: 1, maxSessionLoss: 1, maxDailyLoss: 1,
            maxConsecutiveLosses: 2, maxTradesPerSession: 4, cooldownMs: 0,
        });
        expect(() => authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000)).toThrow();
    });

    it('releases reservations for known definitive rejections but retains ambiguous outcomes', () => {
        authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000);
        releaseRejectedPurchase('VRTC100', 'demo', 0.5, 'MarketIsClosed');
        let snapshot = getRiskDashboard('VRTC100', 'demo').snapshot;
        expect(snapshot?.openExposure).toBe(0);
        expect(snapshot?.tradesThisSession).toBe(0);

        authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 2000);
        releaseRejectedPurchase('VRTC100', 'demo', 0.5, 'DisconnectError');
        snapshot = getRiskDashboard('VRTC100', 'demo').snapshot;
        expect(snapshot?.openExposure).toBe(0.5);
        expect(snapshot?.tradesThisSession).toBe(1);
    });

    it('updates P/L and releases reserved exposure once per settled contract', () => {
        authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000);
        recordRiskSettlement('VRTC100', 'demo', 'C-1', -0.5, 0.5);
        recordRiskSettlement('VRTC100', 'demo', 'C-1', -0.5, 0.5);
        const { snapshot } = getRiskDashboard('VRTC100', 'demo');
        expect(snapshot?.sessionProfit).toBe(-0.5);
        expect(snapshot?.consecutiveLosses).toBe(1);
        expect(snapshot?.openExposure).toBe(0);
    });

    it('preserves daily P/L and open exposure across a new browser session', () => {
        authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000);
        recordRiskSettlement('VRTC100', 'demo', 'C-DAY', -0.5, 0.5);
        sessionStorage.clear();
        const dashboard = getRiskDashboard('VRTC100', 'demo');
        expect(dashboard.snapshot?.dailyProfit).toBe(-0.5);
        expect(dashboard.snapshot?.openExposure).toBe(0);
        expect(dashboard.snapshot?.sessionProfit).toBe(0);
    });

    it('carries unsettled exposure into a fresh browser session', () => {
        authorizeAndReservePurchase('VRTC100', 'demo', 0.5, 1000);
        sessionStorage.clear();
        const dashboard = getRiskDashboard('VRTC100', 'demo');
        expect(dashboard.snapshot?.openExposure).toBe(0.5);
    });

    it('reconciles open positions and requires a fresh in-memory proof', () => {
        const exposure = reconcileRiskExposure('CR100', 'real', [
            { contract_id: 'C1', buy_price: 0.4 },
            { contract_id: 'C2', buy_price: 0.6 },
        ]);
        expect(exposure).toBe(1);
        expect(isRiskSessionReconciled('CR100', 'real')).toBe(true);
        expect(getRiskDashboard('CR100', 'real').snapshot?.openExposure).toBe(1);
        sessionStorage.clear();
        expect(isRiskSessionReconciled('CR100', 'real')).toBe(true);
    });

    it('keeps an emergency halt active after a new browser session', () => {
        haltRiskSession('VRTC100', 'demo');
        sessionStorage.clear();
        expect(getRiskDashboard('VRTC100', 'demo').snapshot?.halted).toBe(true);
        resetRiskSession('VRTC100', 'demo');
        expect(getRiskDashboard('VRTC100', 'demo').snapshot?.halted).toBe(true);
    });

    it('supports manual halt and explicit reset', () => {
        haltRiskSession('VRTC100', 'demo');
        expect(() => authorizeAndReservePurchase('VRTC100', 'demo', 0.1, 1000)).toThrow(/halted/);
        resetRiskSession('VRTC100', 'demo');
        expect(() => authorizeAndReservePurchase('VRTC100', 'demo', 0.1, 1000)).toThrow(/halted/);
        resumeRiskSession('VRTC100', 'demo');
        expect(() => authorizeAndReservePurchase('VRTC100', 'demo', 0.1, 1000)).not.toThrow();
    });
});
