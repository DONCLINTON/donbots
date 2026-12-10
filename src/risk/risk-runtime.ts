import { applySettledTrade, createRiskSnapshot, evaluatePurchase, recordPurchase } from './risk-engine';
import { DEFAULT_RISK_POLICY, RiskPolicy, RiskSnapshot, TradingAccountMode } from './risk.types';
import { assertRealTradingSessionUnlocked, lockRealTradingSession } from './real-trading-session';

const POLICY_PREFIX = 'donbots_risk_policy_v1';
const SNAPSHOT_PREFIX = 'donbots_risk_snapshot_v1';
const AUDIT_PREFIX = 'donbots_risk_audit_v1';
const SETTLED_PREFIX = 'donbots_risk_settled_v1';
const DAILY_PREFIX = 'donbots_risk_daily_v1';
const EXPOSURE_PREFIX = 'donbots_risk_exposure_v1';
const HALT_PREFIX = 'donbots_risk_halt_v1';
const reconciledAccounts = new Set<string>();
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
const reconciliationKey = (accountId: string, mode: TradingAccountMode) => key('risk-reconciled', accountId, mode);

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

const getPersistentDaily = (accountId: string, mode: TradingAccountMode) => {
    try {
        const raw = localStorage.getItem(key(DAILY_PREFIX, accountId, mode));
        if (!raw) return { tradingDay: todayUtc(), profit: 0 };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.tradingDay !== 'string' || !Number.isFinite(parsed.profit)) {
            throw new Error('Invalid daily risk record.');
        }
        return parsed.tradingDay === todayUtc()
            ? parsed
            : { tradingDay: todayUtc(), profit: 0 };
    } catch {
        markPersistenceFault();
        throw new Error('Persistent daily risk record is unavailable or corrupted. Purchase blocked.');
    }
};

const getPersistentHalt = (accountId: string, mode: TradingAccountMode): boolean => {
    try {
        const raw = localStorage.getItem(key(HALT_PREFIX, accountId, mode));
        if (raw === null) return false;
        if (raw !== '0' && raw !== '1') throw new Error('Invalid halt record.');
        return raw === '1';
    } catch {
        markPersistenceFault();
        throw new Error('Persistent emergency-stop state is unavailable or corrupted. Purchase blocked.');
    }
};

const getPersistentExposure = (accountId: string, mode: TradingAccountMode): number => {
    try {
        const raw = localStorage.getItem(key(EXPOSURE_PREFIX, accountId, mode));
        if (raw === null) return 0;
        const exposure = Number(raw);
        if (!Number.isFinite(exposure) || exposure < 0) throw new Error('Invalid exposure record.');
        return exposure;
    } catch {
        markPersistenceFault();
        throw new Error('Persistent open-exposure record is unavailable or corrupted. Purchase blocked.');
    }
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

    let snapshot: RiskSnapshot;
    if (!raw) {
        snapshot = createRiskSnapshot(accountId, mode);
    } else {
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
            snapshot = parsed;
        } catch {
            markPersistenceFault();
            throw new Error('Risk session data is corrupted or belongs to another account. Purchase blocked.');
        }
    }

    const daily = getPersistentDaily(accountId, mode);
    snapshot.dailyProfit = daily.profit;
    snapshot.tradingDay = daily.tradingDay;
    snapshot.openExposure = Math.max(snapshot.openExposure, getPersistentExposure(accountId, mode));
    snapshot.halted = snapshot.halted || getPersistentHalt(accountId, mode);
    return snapshot;
};

const saveSnapshot = (snapshot: RiskSnapshot): boolean => {
    const tradingDay = todayUtc();
    const sessionSaved = writeJson(sessionStorage, key(SNAPSHOT_PREFIX, snapshot.accountId, snapshot.mode), {
        ...snapshot,
        tradingDay,
    });
    const dailySaved = writeJson(localStorage, key(DAILY_PREFIX, snapshot.accountId, snapshot.mode), {
        tradingDay,
        profit: snapshot.dailyProfit,
    });
    let exposureSaved = false;
    let haltSaved = false;
    try {
        localStorage.setItem(key(EXPOSURE_PREFIX, snapshot.accountId, snapshot.mode), String(snapshot.openExposure));
        localStorage.setItem(key(HALT_PREFIX, snapshot.accountId, snapshot.mode), snapshot.halted ? '1' : '0');
        exposureSaved = true;
        haltSaved = true;
    } catch {
        exposureSaved = false;
        haltSaved = false;
    }
    return sessionSaved && dailySaved && exposureSaved && haltSaved;
};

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

export const isRiskSessionReconciled = (accountId: string, mode: TradingAccountMode): boolean =>
    Boolean(accountId && reconciledAccounts.has(reconciliationKey(accountId, mode)));

export const invalidateAllRiskReconciliations = (): void => {
    reconciledAccounts.clear();
    lockRealTradingSession();
};

export const invalidateRiskReconciliation = (accountId: string, mode: TradingAccountMode): void => {
    if (!accountId) return;
    reconciledAccounts.delete(reconciliationKey(accountId, mode));
    lockRealTradingSession();
};

export const reconcileRiskExposure = (
    accountId: string,
    mode: TradingAccountMode,
    contracts: Array<{ contract_id: string | number; buy_price: number }>
): number => {
    if (!accountId) throw new Error('Cannot reconcile without an active account.');
    const contractIds = new Set<string>();
    let exposure = 0;
    for (const contract of contracts) {
        const contractId = String(contract.contract_id ?? '');
        const stake = Number(contract.buy_price);
        if (!contractId || !Number.isFinite(stake) || stake < 0) {
            throw new Error('Deriv returned an invalid open-contract record. Risk reconciliation aborted.');
        }
        if (contractIds.has(contractId)) continue;
        contractIds.add(contractId);
        exposure += stake;
    }
    const snapshot = getSnapshot(accountId, mode);
    const next = { ...snapshot, openExposure: exposure };
    if (!saveSnapshot(next)) {
        markPersistenceFault();
        throw new Error('Unable to persist reconciled open exposure. Trading remains blocked.');
    }
    reconciledAccounts.add(reconciliationKey(accountId, mode));
    appendAudit({
        at: Date.now(),
        accountId,
        mode,
        stake: exposure,
        allowed: true,
        code: 'PORTFOLIO_RECONCILED',
        reason: `Deriv portfolio reconciled: ${contractIds.size} open contract(s), exposure ${exposure}.`,
    });
    return exposure;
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
    if (mode === 'real') {
        assertRealTradingSessionUnlocked(accountId);
        if (!isRiskSessionReconciled(accountId, mode)) throw new Error('Risk reconciliation required. Open Risk Control Center and reconcile open Deriv contracts before trading.');
    }

    const snapshot = getSnapshot(accountId, mode);
    const policy = getRiskPolicy(accountId, mode);
    const decision = evaluatePurchase({ accountId, mode, stake, now }, snapshot, policy);

    if (decision.allowed === false) {
        if (!appendAudit({
            at: now,
            accountId,
            mode,
            stake,
            allowed: false,
            code: decision.code,
            reason: decision.reason,
        })) {
            markPersistenceFault();
            throw new Error('Risk audit storage unavailable. Purchase blocked.');
        }
        const error = new Error(decision.reason);
        (error as Error & { code?: string }).code = decision.code;
        throw error;
    }

    if (!appendAudit({
        at: now,
        accountId,
        mode,
        stake,
        allowed: true,
        code: 'APPROVED',
        reason: 'Purchase reserved within configured limits.',
    })) {
        markPersistenceFault();
        throw new Error('Risk audit storage unavailable. Purchase blocked.');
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
    try {
        const snapshot = getSnapshot(accountId, mode);
        const next = {
            ...snapshot,
            openExposure: Math.max(0, snapshot.openExposure - stake),
            tradesThisSession: Math.max(0, snapshot.tradesThisSession - 1),
        };
        if (!saveSnapshot(next)) { markPersistenceFault(); return; }
        appendAudit({
            at: Date.now(), accountId, mode, stake, allowed: false,
            code: 'REJECTED_RELEASED',
            reason: `Definitive rejection (${reasonCode}); reserved exposure released.`,
        });
    } catch {
        markPersistenceFault();
    }
};

export const recordRiskSettlement = (
    accountId: string,
    mode: TradingAccountMode,
    contractId: string,
    profit: number,
    stake: number
): void => {
    if (!accountId || !contractId || !Number.isFinite(profit) || !Number.isFinite(stake)) return;
    try {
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
    } catch {
        markPersistenceFault();
    }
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
    fresh.dailyProfit = current.dailyProfit;
    fresh.halted = current.halted;
    if (!saveSnapshot(fresh)) { markPersistenceFault(); throw new Error('Risk session storage unavailable; counters were not reset.'); }
    appendAudit({ at: Date.now(), accountId, mode, stake: 0, allowed: true, code: 'SESSION_RESET', reason: 'Risk counters reset by user.' });
};

export const getRiskDashboard = (accountId: string, mode: TradingAccountMode) => {
    if (!accountId) return { snapshot: null, policy: { ...DEFAULT_RISK_POLICY }, audit: [] as RiskAuditEntry[], reconciled: false };
    const storageKey = key(AUDIT_PREFIX, accountId, mode);
    let audit: RiskAuditEntry[] = [];
    try {
        audit = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    } catch {
        audit = [];
    }
    return { snapshot: getSnapshot(accountId, mode), policy: getRiskPolicy(accountId, mode), audit, reconciled: isRiskSessionReconciled(accountId, mode) };
};

export const clearRiskSessionStorage = (): void => {
    reconciledAccounts.clear();
    try {
        Object.keys(sessionStorage).filter(k => k.startsWith('donbots_risk_')).forEach(k => sessionStorage.removeItem(k));
    } catch {
        // Best-effort cleanup only.
    }
};
