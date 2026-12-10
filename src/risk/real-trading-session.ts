let unlockedAccountId: string | null = null;

/**
 * The unlock exists only in this JavaScript runtime. A page reload, new tab,
 * browser restart, logout, or account change therefore starts locked.
 */
export const lockRealTradingSession = (): void => {
    unlockedAccountId = null;
};

export const unlockRealTradingSession = (accountId: string): void => {
    unlockedAccountId = accountId || null;
};

export const isRealTradingSessionUnlocked = (accountId: string): boolean =>
    Boolean(accountId && unlockedAccountId === accountId);

export const assertRealTradingSessionUnlocked = (accountId: string): void => {
    if (unlockedAccountId && unlockedAccountId !== accountId) lockRealTradingSession();
    if (!isRealTradingSessionUnlocked(accountId)) {
        const error = new Error('Real trading is locked. Unlock real trading for this session before purchasing.');
        (error as Error & { code?: string }).code = 'DON_REAL_SESSION_LOCKED';
        throw error;
    }
};
