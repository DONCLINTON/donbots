import React, { useEffect, useMemo, useState } from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { isDemoAccount } from '@/utils/account-helpers';
import {
    getRiskDashboard, saveRiskPolicy, haltRiskSession, resumeRiskSession, resetRiskSession,
} from '@/risk/risk-runtime';
import { isRealTradingSessionUnlocked, unlockRealTradingSession } from '@/risk/real-trading-session';
import { RiskPolicy, TradingAccountMode } from '@/risk/risk.types';
import './risk-control.scss';

const fields: { key: keyof RiskPolicy; label: string; step: string; help: string }[] = [
    { key: 'maxStake', label: 'Maximum stake', step: '0.01', help: 'Maximum amount allowed for one purchase.' },
    { key: 'maxOpenExposure', label: 'Maximum open exposure', step: '0.01', help: 'Maximum combined stake reserved across unsettled contracts.' },
    { key: 'maxSessionLoss', label: 'Session loss limit', step: '0.01', help: 'Stop new purchases when session P/L reaches this loss.' },
    { key: 'maxDailyLoss', label: 'Daily loss limit', step: '0.01', help: 'Stop new purchases when UTC-day P/L reaches this loss.' },
    { key: 'maxConsecutiveLosses', label: 'Consecutive loss limit', step: '1', help: 'Stop after this many consecutive losing settlements.' },
    { key: 'maxTradesPerSession', label: 'Maximum trades per session', step: '1', help: 'Maximum accepted purchases in this browser session.' },
    { key: 'cooldownMs', label: 'Trade cooldown (milliseconds)', step: '100', help: 'Minimum delay between accepted purchases.' },
];

const RiskControl = () => {
    const { activeLoginid } = useApiBase();
    const mode: TradingAccountMode = isDemoAccount(activeLoginid) ? 'demo' : 'real';
    const [policy, setPolicy] = useState<RiskPolicy | null>(null);
    const [snapshot, setSnapshot] = useState<any>(null);
    const [audit, setAudit] = useState<any[]>([]);
    const [notice, setNotice] = useState('');
    const [unlocked, setUnlocked] = useState(false);

    const refresh = () => {
        if (!activeLoginid) return;
        try {
            const result = getRiskDashboard(activeLoginid, mode);
            setPolicy(result.policy);
            setSnapshot(result.snapshot);
            setAudit(result.audit);
            setUnlocked(isRealTradingSessionUnlocked(activeLoginid));
        } catch (error) {
            setPolicy(null);
            setSnapshot(null);
            setAudit([]);
            setNotice(error instanceof Error ? error.message : 'Risk data could not be loaded. Trading remains blocked.');
        }
    };

    useEffect(() => { refresh(); }, [activeLoginid, mode]);

    const currency = useMemo(() => {
        try {
            const accounts = JSON.parse(localStorage.getItem('clientAccounts') || '{}');
            return accounts[activeLoginid]?.currency || '';
        } catch { return ''; }
    }, [activeLoginid]);

    const update = (key: keyof RiskPolicy, value: string) => {
        setPolicy(current => current ? { ...current, [key]: Number(value) } : current);
    };

    const save = () => {
        try {
            if (!activeLoginid || !policy) throw new Error('Log in and select an account before configuring risk limits.');
            saveRiskPolicy(activeLoginid, mode, policy);
            setNotice('Risk limits saved for this account and account mode.');
            refresh();
        } catch (error) {
            setNotice(error instanceof Error ? error.message : 'Unable to save risk limits.');
        }
    };

    const toggleHalt = () => {
        if (!activeLoginid) return;
        if (snapshot?.halted) resumeRiskSession(activeLoginid, mode);
        else haltRiskSession(activeLoginid, mode);
        refresh();
    };

    const reset = () => {
        if (!activeLoginid || !window.confirm('Reset this account session risk counters? This does not close existing contracts.')) return;
        try {
            resetRiskSession(activeLoginid, mode);
            setNotice('Risk counters reset.');
            refresh();
        } catch (error) {
            setNotice(error instanceof Error ? error.message : 'Unable to reset risk counters.');
        }
    };

    const unlock = () => {
        if (!activeLoginid || mode !== 'real') return;
        const accepted = window.confirm('Unlock REAL trading for this account for the current browser session? Real trades can lose money. Risk limits must be configured and understood before proceeding.');
        if (!accepted) return;
        unlockRealTradingSession(activeLoginid);
        setNotice('Real trading unlocked for this account until this browser session ends or you switch accounts.');
        refresh();
    };

    return (
        <main className='don-risk'>
            <header className='don-risk__header'>
                <div><span>DONBOTS // CAPITAL PROTECTION</span><h1>Risk Control Center</h1><p>Execution-boundary controls, account isolation and session telemetry.</p></div>
                <div className={`don-risk__mode ${mode === 'demo' ? 'is-demo' : 'is-real'}`}>{mode.toUpperCase()} ACCOUNT</div>
            </header>

            {!activeLoginid ? <section className='don-risk__empty'>Log in to Deriv and select an account to configure risk controls.</section> : <>
                <section className='don-risk__account'>
                    <div><span>ACTIVE ACCOUNT</span><strong>{activeLoginid}</strong></div>
                    <div><span>CURRENCY</span><strong>{currency || '—'}</strong></div>
                    <div><span>REAL TRADING</span><strong>{mode === 'demo' ? 'LOCKED — DEMO SELECTED' : unlocked ? 'UNLOCKED THIS SESSION' : 'LOCKED'}</strong></div>
                    {mode === 'real' && <button className='don-risk__unlock' onClick={unlock} disabled={unlocked}>{unlocked ? 'REAL SESSION UNLOCKED' : 'UNLOCK REAL TRADING'}</button>}
                </section>

                <section className='don-risk__metrics'>
                    <article><span>SESSION P/L</span><strong className={(snapshot?.sessionProfit || 0) < 0 ? 'negative' : ''}>{Number(snapshot?.sessionProfit || 0).toFixed(2)} {currency}</strong></article>
                    <article><span>UTC DAILY P/L</span><strong className={(snapshot?.dailyProfit || 0) < 0 ? 'negative' : ''}>{Number(snapshot?.dailyProfit || 0).toFixed(2)} {currency}</strong></article>
                    <article><span>RESERVED EXPOSURE</span><strong>{Number(snapshot?.openExposure || 0).toFixed(2)} {currency}</strong></article>
                    <article><span>TRADES THIS SESSION</span><strong>{snapshot?.tradesThisSession || 0}</strong></article>
                    <article><span>CONSECUTIVE LOSSES</span><strong>{snapshot?.consecutiveLosses || 0}</strong></article>
                    <article><span>ENGINE STATUS</span><strong className={snapshot?.halted ? 'negative' : 'positive'}>{snapshot?.halted ? 'HALTED' : 'ARMED'}</strong></article>
                </section>

                <section className='don-risk__grid'>
                    <article className='don-risk__panel'>
                        <div className='don-risk__panel-head'><div><span>01 / LIMIT CONFIGURATION</span><h2>Account risk profile</h2></div><button onClick={save}>SAVE LIMITS</button></div>
                        <div className='don-risk__fields'>
                            {fields.map(field => <label key={field.key}><span>{field.label}</span><input type='number' min='0' step={field.step} value={policy?.[field.key] ?? ''} onChange={event => update(field.key, event.target.value)} /><small>{field.help}</small></label>)}
                        </div>
                        <p className='don-risk__disclaimer'>Limits are saved separately for demo and real accounts. Client-side controls are an additional safeguard, not a guarantee against losses or a substitute for monitoring the Deriv account.</p>
                    </article>
                    <article className='don-risk__panel'>
                        <div className='don-risk__panel-head'><div><span>02 / SESSION OPERATIONS</span><h2>Emergency controls</h2></div></div>
                        <p>Halt blocks new purchases through the central DONBOTS gateway. Existing open contracts continue to be tracked and are not automatically closed.</p>
                        <button className={snapshot?.halted ? 'don-risk__resume' : 'don-risk__halt'} onClick={toggleHalt}>{snapshot?.halted ? 'RESUME NEW PURCHASES' : 'HALT NEW PURCHASES'}</button>
                        <button className='don-risk__reset' onClick={reset}>RESET SESSION COUNTERS</button>
                        {mode === 'demo' && <div className='don-risk__locked-note'>Real trading remains locked while a demo account is selected. Switch accounts using the Deriv account selector.</div>}
                        {notice && <div className='don-risk__notice'>{notice}</div>}
                    </article>
                </section>

                <section className='don-risk__panel don-risk__audit'>
                    <div className='don-risk__panel-head'><div><span>03 / EXECUTION AUDIT</span><h2>Risk decision log</h2></div><button onClick={refresh}>REFRESH</button></div>
                    {audit.length ? audit.slice(0, 30).map((entry, index) => <div className='don-risk__audit-row' key={`${entry.at}-${index}`}><time>{new Date(entry.at).toLocaleTimeString()}</time><b>{entry.code}</b><span>{entry.reason}</span></div>) : <p>No risk events recorded for this session yet.</p>}
                </section>
            </>}
        </main>
    );
};

export default RiskControl;
