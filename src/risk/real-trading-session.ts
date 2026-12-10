const REAL_UNLOCK_KEY = 'donbots_real_trading_unlock';

export const lockRealTradingSession = (): void => {
    try {
        sessionStorage.removeItem(REAL_UNLOCK_KEY);
    } catch {
        // If session storage is unavailable, real trading remains locked.
    }
};

export const unlockRealTradingSession = (accountId: string): void => {
    if (!accountId) return;
    try {
        sessionStorage.setItem(REAL_UNLOCK_KEY, accountId);
    } catch {
        // Fail closed: inability to persist the unlock must not enable live trading.
    }
};

export const isRealTradingSessionUnlocked = (accountId: string): boolean => {
    if (!accountId) return false;
    try {
        return sessionStorage.getItem(REAL_UNLOCK_KEY) === accountId;
    } catch {
        return false;
    }
};

export const assertRealTradingSessionUnlocked = (accountId: string): void => {
    if (!isRealTradingSessionUnlocked(accountId)) {
        const error = new Error('Real trading is locked. Unlock real trading for this session before purchasing.');
        (error as Error & { code?: string }).code = 'DON_REAL_SESSION_LOCKED';
        throw error;
    }
};
