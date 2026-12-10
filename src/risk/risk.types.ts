export type TradingAccountMode = 'demo' | 'real';

export type RiskPolicy = {
    maxStake: number;
    maxOpenExposure: number;
    maxSessionLoss: number;
    maxDailyLoss: number;
    maxConsecutiveLosses: number;
    maxTradesPerSession: number;
    cooldownMs: number;
};

export type RiskSnapshot = {
    accountId: string;
    mode: TradingAccountMode;
    sessionStartedAt: number;
    tradingDay: string;
    sessionProfit: number;
    dailyProfit: number;
    consecutiveLosses: number;
    tradesThisSession: number;
    openExposure: number;
    lastPurchaseAt: number | null;
    halted: boolean;
};

export type PurchaseIntent = {
    accountId: string;
    mode: TradingAccountMode;
    stake: number;
    now?: number;
};

export type RiskDecision =
    | { allowed: true; reason: 'within_limits' }
    | { allowed: false; code: string; reason: string };

export const DEFAULT_RISK_POLICY: Readonly<RiskPolicy> = Object.freeze({
    maxStake: 1,
    maxOpenExposure: 5,
    maxSessionLoss: 10,
    maxDailyLoss: 20,
    maxConsecutiveLosses: 5,
    maxTradesPerSession: 100,
    cooldownMs: 0,
});
