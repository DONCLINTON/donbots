import { applySettledTrade, createRiskSnapshot, evaluatePurchase, recordPurchase } from './risk-engine';
import { DEFAULT_RISK_POLICY, RiskPolicy, RiskSnapshot, TradingAccountMode } from './risk.types';
import { assertRealTradingSessionUnlocked } from './real-trading-session';

const POLICY_PREFIX = 'donbots_risk_policy_v1';
const SNAPSHOT_PREFIX = 'donbots_risk_snapshot_v1';
const AUDIT_PREFIX = 'donbots_risk_audit_v1';
const SETTLED_PREFIX = 'donbots_risk_settled_v1';
const PERSISTENCE_FAULT_KEY = 'donbots_risk_persistence_fault_v1';

type RiskAuditEntry = {
    at: number;
    accountId: string;
    mode: TradingAccountMode;
    stake: number;
    allowed: boolean;
    code: string;
    reason: string;
};

const key = (prefix: string, accountId: string, mode: TradingAccountMode) =>
    `${prefix}:${mode}:${accountId}`;

const writeJson = (storage: Storage, storageKey: string, value: unknown): boolean => {
    try {
        storage.setItem(storageKey, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
};

const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

const markPersistenceFault = (): void => {
    try { sessionStorage.setItem(PERSISTENCE_FAULT_KEY, '1'); } catch { /* fail closed below */ }
};

const isValidPolicy = (policy: RiskPolicy): boolean => {
    const values = Object.values(policy);
    return values.every(value => Number.isFinite(value) && value >= 0) &&
        policy.maxStake > 0 && policy.maxOpenExposure > 0 &&
        policy.maxSessionLoss > 0 && policy.maxDailyLoss > 0 &&
        Number.isInteger(policy.maxConsecutiveLosses) && policy.maxConsecutiveLosses > 0 &&
        Number.isInteger(policy.maxTradesPerSession) && policy.maxTradesPerSession > 0 &&
        Number.isInteger(policy.cooldownMs);
};

export const getRiskPolicy = (accountId: string, mode: TradingAccountMode): RiskPolicy => {
    if (!accountId) return { ...DEFAULT_RISK_POLICY };
    try {
        const raw = localStorage.getItem(key(POLICY_PREFIX, accountId, mode));
        if (!raw) return { ...DEFAULT_RISK_POLICY };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid risk policy format.');
        const policy = { ...DEFAULT_RISK_POLICY, ...parsed } as RiskPolicy;
        if (!isValidPolicy(policy)) throw new Error('Stored risk policy contains invalid limits.');
        return policy;
    } catch {
        throw new Error('Risk policy storage is unavailable or corrupted. Trading is blocked until risk settings are repaired.');
    }
};

export const saveRiskPolicy = (accountId: string, mode: TradingAccountMode, policy: RiskPolicy): void => {
    if (!accountId) throw new Error('Cannot save risk settings without an active account.');
    if (!isValidPolicy(policy)) {
        throw new Error('Risk limits must be valid non-negative numbers; stake and trade count must be greater than zero.');
    }
    if (!writeJson(localStorage, key(POLICY_PREFIX, accountId, mode), policy)) throw new Error('Risk settings could not be saved. Browser storage is unavailable.');
};

const getSnapshot = (accountId: string, mode: TradingAccountMode): RiskSnapshot => {
    const storageKey = key(SNAPSHOT_PREFIX, accountId, mode);
    let raw: string | null;
    try {
        raw = sessionStorage.getItem(storageKey);
    } catch {
        markPersistenceFault();
        throw new Error('Risk session storage is unavailable. Purchase blocked.');
    }
    if (!raw) return createRiskSnapshot(accountId, mode);

    try {
        const parsed = JSON.parse(raw) as RiskSnapshot;
        const numericFields = [
            parsed.sessionStartedAt, parsed.sessionProfit, parsed.dailyProfit,
            parsed.consecutiveLosses, parsed.tradesThisSession, parsed.openExposure,
        ];
        if (
            !parsed || parsed.accountId !== accountId || parsed.mode !== mode ||
            numericFields.some(value => !Number.isFinite(value)) ||
            typeof parsed.halted !== 'boolean' ||
            (parsed.lastPurchaseAt !== null && !Number.isFinite(parsed.lastPurchaseAt))
        ) throw new Error('Risk snapshot validation failed.');

        const day = todayUtc();
        if (parsed.tradingDay !== day) {
            parsed.tradingDay = day;
            parsed.dailyProfit = 0;
        }
        return parsed;
    } catch {
        markPersistenceFault();
        throw new Error('Risk session data is corrupted or belongs to another account. Purchase blocked.');
    }
};

const saveSnapshot = (snapshot: RiskSnapshot): boolean =>
    writeJson(sessionStorage, key(SNAPSHOT_PREFIX, snapshot.accountId, snapshot.mode), {
        ...snapshot,
        tradingDay: todayUtc(),
    });

const appendAudit = (entry: RiskAuditEntry): boolean => {
    const storageKey = key(AUDIT_PREFIX, entry.accountId, entry.mode);
    let entries: RiskAuditEntry[] = [];
    try {
        entries = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    } catch {
        entries = [];
    }
    return writeJson(sessionStorage, storageKey, [entry, ...entries].slice(0, 300));
};

export const authorizeAndReservePurchase = (
    accountId: string,
    mode: TradingAccountMode,
    stake: number,
    now = Date.now()
): RiskSnapshot => {
    if (!accountId) throw new Error('No active Deriv account ID. Purchase blocked.');
    try {
        if (sessionStorage.getItem(PERSISTENCE_FAULT_KEY) === '1') throw new Error('Risk storage is in an unsafe state. Reset the application session and reconcile open contracts before trading.');
    } catch {
        throw new Error('Risk storage is unavailable. Purchase blocked.');
    }
    if (mode === 'real') assertRealTradingSessionUnlocked(accountId);

    const snapshot = getSnapshot(accountId, mode);
    const policy = getRiskPolicy(accountId, mode);
    const decision = evaluatePurchase({ accountId, mode, stake, now }, snapshot, policy);

    if (!appendAudit({
        at: now,
        accountId,
        mode,
        stake,
        allowed: decision.allowed,
        code: decision.allowed ? 'APPROVED' : decision.code,
        reason: decision.allowed ? 'Purchase reserved within configured limits.' : decision.reason,
    })) {
        markPersistenceFault();
        throw new Error('Risk audit storage unavailable. Purchase blocked.');
    }

    if (!decision.allowed) {
        const error = new Error(decision.reason);
        (error as Error & { code?: string }).code = decision.code;
        throw error;
    }

    const next = recordPurchase(snapshot, stake, now);
    if (!saveSnapshot(next)) {
        markPersistenceFault();
        throw new Error('Risk session storage unavailable. Purchase blocked.');
    }
    return next;
};

export const releaseRejectedPurchase = (
    accountId: string,
    mode: TradingAccountMode,
    stake: number,
    reasonCode: string
): void => {
    const definitiveRejections = ['RateLimit', 'MarketIsClosed', 'PriceMoved', 'InvalidContractProposal', 'InvalidContractType', 'InvalidContractDuration', 'InvalidContractBarrier', 'InvalidAmount', 'InvalidSymbol', 'InvalidCurrency', 'InsufficientBalance'];
    if (!accountId || !Number.isFinite(stake) || stake <= 0 || !definitiveRejections.includes(reasonCode)) return;
    const snapshot = getSnapshot(accountId, mode);
    const next = {
        ...snapshot,
        openExposure: Math.max(0, snapshot.openExposure - stake),
        tradesThisSession: Math.max(0, snapshot.tradesThisSession - 1),
    };
    if (!saveSnapshot(next)) {
        markPersistenceFault();
        return;
    }
    appendAudit({
        at: Date.now(),
        accountId,
        mode,
        stake,
        allowed: false,
        code: 'REJECTED_RELEASED',
        reason: `Definitive rejection (${reasonCode}); reserved exposure released.`,
    });
};

export const recordRiskSettlement = (
    accountId: string,
    mode: TradingAccountMode,
    contractId: string,
    profit: number,
    stake: number
): void => {
    if (!accountId || !contractId || !Number.isFinite(profit) || !Number.isFinite(stake)) return;
    const settledKey = key(SETTLED_PREFIX, accountId, mode);
    let settled: string[] = [];
    try {
        settled = JSON.parse(sessionStorage.getItem(settledKey) || '[]');
    } catch {
        settled = [];
    }
    if (settled.includes(contractId)) return;

    const snapshot = getSnapshot(accountId, mode);
    const next = applySettledTrade(snapshot, profit, stake);
    if (!writeJson(sessionStorage, settledKey, [...settled, contractId].slice(-1000)) || !saveSnapshot(next)) {
        markPersistenceFault();
        return;
    }
    appendAudit({
        at: Date.now(),
        accountId,
        mode,
        stake,
        allowed: true,
        code: 'SETTLED',
        reason: `Contract ${contractId} settled with P/L ${profit}.`,
    });
};

export const haltRiskSession = (accountId: string, mode: TradingAccountMode): void => {
    if (!accountId) return;
    const snapshot = getSnapshot(accountId, mode);
    if (!saveSnapshot({ ...snapshot, halted: true })) { markPersistenceFault(); throw new Error('Risk session storage unavailable; halt state could not be persisted.'); }
    appendAudit({ at: Date.now(), accountId, mode, stake: 0, allowed: false, code: 'MANUAL_HALT', reason: 'Risk session manually halted.' });
};

export const resumeRiskSession = (accountId: string, mode: TradingAccountMode): void => {
    if (!accountId) return;
    const snapshot = getSnapshot(accountId, mode);
    if (!saveSnapshot({ ...snapshot, halted: false })) { markPersistenceFault(); throw new Error('Risk session storage unavailable; resume state could not be persisted.'); }
    appendAudit({ at: Date.now(), accountId, mode, stake: 0, allowed: true, code: 'MANUAL_RESUME', reason: 'Risk session manually resumed.' });
};

export const resetRiskSession = (accountId: string, mode: TradingAccountMode): void => {
    if (!accountId) return;
    const current = getSnapshot(accountId, mode);
    if (current.openExposure > 0) throw new Error('Cannot reset risk counters while unsettled exposure remains. Wait for contracts to settle or reconcile them first.');
    const fresh = createRiskSnapshot(accountId, mode);
    if (!saveSnapshot(fresh)) { markPersistenceFault(); throw new Error('Risk session storage unavailable; counters were not reset.'); }
    appendAudit({ at: Date.now(), accountId, mode, stake: 0, allowed: true, code: 'SESSION_RESET', reason: 'Risk counters reset by user.' });
};

export const getRiskDashboard = (accountId: string, mode: TradingAccountMode) => {
    if (!accountId) return { snapshot: null, policy: { ...DEFAULT_RISK_POLICY }, audit: [] as RiskAuditEntry[] };
    const storageKey = key(AUDIT_PREFIX, accountId, mode);
    let audit: RiskAuditEntry[] = [];
    try {
        audit = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    } catch {
        audit = [];
    }
    return { snapshot: getSnapshot(accountId, mode), policy: getRiskPolicy(accountId, mode), audit };
};

export const clearRiskSessionStorage = (): void => {
    try {
        Object.keys(sessionStorage).filter(k => k.startsWith('donbots_risk_')).forEach(k => sessionStorage.removeItem(k));
    } catch {
        // Best-effort cleanup only.
    }
};
