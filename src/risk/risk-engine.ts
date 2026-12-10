import {
    DEFAULT_RISK_POLICY,
    PurchaseIntent,
    RiskDecision,
    RiskPolicy,
    RiskSnapshot,
} from './risk.types';

const deny = (code: string, reason: string): RiskDecision => ({ allowed: false, code, reason });

export const createRiskSnapshot = (
    accountId: string,
    mode: 'demo' | 'real',
    now = Date.now()
): RiskSnapshot => ({
    accountId,
    mode,
    sessionStartedAt: now,
    tradingDay: new Date(now).toISOString().slice(0, 10),
    sessionProfit: 0,
    dailyProfit: 0,
    consecutiveLosses: 0,
    tradesThisSession: 0,
    openExposure: 0,
    lastPurchaseAt: null,
    halted: false,
});

export const evaluatePurchase = (
    intent: PurchaseIntent,
    snapshot: RiskSnapshot,
    policy: RiskPolicy = DEFAULT_RISK_POLICY
): RiskDecision => {
    const now = intent.now ?? Date.now();

    if (snapshot.halted) return deny('HALTED', 'Trading has been halted by the risk controller.');
    if (!intent.accountId || intent.accountId !== snapshot.accountId || intent.mode !== snapshot.mode) {
        return deny('ACCOUNT_MISMATCH', 'The active account does not match this risk session.');
    }
    if (!Number.isFinite(intent.stake) || intent.stake <= 0) {
        return deny('INVALID_STAKE', 'Stake must be a positive finite number.');
    }
    if (intent.stake > policy.maxStake) return deny('MAX_STAKE', 'Stake exceeds the configured maximum.');
    if (snapshot.openExposure + intent.stake > policy.maxOpenExposure) {
        return deny('MAX_EXPOSURE', 'The purchase would exceed the open-exposure limit.');
    }
    if (snapshot.sessionProfit - intent.stake < -Math.abs(policy.maxSessionLoss)) {
        return deny('SESSION_LOSS', 'The session loss limit has been reached.');
    }
    if (snapshot.dailyProfit - intent.stake < -Math.abs(policy.maxDailyLoss)) {
        return deny('DAILY_LOSS', 'The daily loss limit has been reached.');
    }
    if (snapshot.consecutiveLosses >= policy.maxConsecutiveLosses) {
        return deny('LOSS_STREAK', 'The consecutive-loss limit has been reached.');
    }
    if (snapshot.tradesThisSession >= policy.maxTradesPerSession) {
        return deny('TRADE_LIMIT', 'The maximum number of session trades has been reached.');
    }
    if (
        snapshot.lastPurchaseAt !== null &&
        now - snapshot.lastPurchaseAt < Math.max(0, policy.cooldownMs)
    ) {
        return deny('COOLDOWN', 'The configured trade cooldown is still active.');
    }

    return { allowed: true, reason: 'within_limits' };
};

export const applySettledTrade = (
    snapshot: RiskSnapshot,
    profit: number,
    stake: number
): RiskSnapshot => {
    if (!Number.isFinite(profit) || !Number.isFinite(stake) || stake < 0) return snapshot;

    return {
        ...snapshot,
        sessionProfit: snapshot.sessionProfit + profit,
        dailyProfit: snapshot.dailyProfit + profit,
        consecutiveLosses: profit < 0 ? snapshot.consecutiveLosses + 1 : profit > 0 ? 0 : snapshot.consecutiveLosses,
        openExposure: Math.max(0, snapshot.openExposure - stake),
    };
};

export const recordPurchase = (snapshot: RiskSnapshot, stake: number, now = Date.now()): RiskSnapshot => ({
    ...snapshot,
    openExposure: snapshot.openExposure + stake,
    tradesThisSession: snapshot.tradesThisSession + 1,
    lastPurchaseAt: now,
});
