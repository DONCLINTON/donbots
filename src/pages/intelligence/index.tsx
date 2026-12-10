import React, { useEffect, useMemo, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { useApiBase } from '@/hooks/useApiBase';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { analyzeDigits, extractLastDigit } from '@/intelligence/digit-analyzer';
import './intelligence.scss';

const MARKETS = [
    { label: 'Volatility 10 Index', value: 'R_10' },
    { label: 'Volatility 25 Index', value: 'R_25' },
    { label: 'Volatility 50 Index', value: 'R_50' },
    { label: 'Volatility 75 Index', value: 'R_75' },
    { label: 'Volatility 100 Index', value: 'R_100' },
    { label: 'Volatility 10 (1s)', value: '1HZ10V' },
    { label: 'Volatility 25 (1s)', value: '1HZ25V' },
    { label: 'Volatility 50 (1s)', value: '1HZ50V' },
    { label: 'Volatility 75 (1s)', value: '1HZ75V' },
    { label: 'Volatility 100 (1s)', value: '1HZ100V' },
];

const WINDOWS = [25, 50, 100, 500, 1000];

const Intelligence = () => {
    const { connectionStatus } = useApiBase();
    const [symbol, setSymbol] = useState('R_100');
    const [windowSize, setWindowSize] = useState(100);
    const [overThreshold, setOverThreshold] = useState(4);
    const [underThreshold, setUnderThreshold] = useState(5);
    const [digits, setDigits] = useState<number[]>([]);
    const [quotes, setQuotes] = useState<string[]>([]);
    const [events, setEvents] = useState<string[]>(['SYSTEM / Scanner module loaded. Waiting for Deriv connection.']);
    const [subscriptionState, setSubscriptionState] = useState('IDLE');

    const analysis = useMemo(() => analyzeDigits(digits.slice(-windowSize)), [digits, windowSize]);
    const isConnected = connectionStatus === CONNECTION_STATUS.OPENED;
    const overCount = digits.slice(-windowSize).filter(digit => digit > overThreshold).length;
    const underCount = digits.slice(-windowSize).filter(digit => digit < underThreshold).length;

    const addEvent = (message: string) => {
        const stamp = new Date().toLocaleTimeString();
        setEvents(current => [`[${stamp}] ${message}`, ...current].slice(0, 40));
    };

    useEffect(() => {
        if (!isConnected || !api_base.api) {
            setSubscriptionState('WAITING FOR API');
            return;
        }

        let subscriptionId: string | undefined;
        const requestId = Date.now();
        setDigits([]);
        setQuotes([]);
        setSubscriptionState('CONNECTING');
        addEvent(`REQUEST /ticks subscribe symbol=${symbol}`);

        const listener = api_base.api.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type !== 'tick' || data?.error) return;
            if (data.req_id !== undefined && data.req_id !== requestId) return;
            if (subscriptionId && data?.subscription?.id && data.subscription.id !== subscriptionId) return;
            if (data.req_id === undefined && !subscriptionId) return;
            const tick = data.tick;
            if (tick?.symbol !== symbol) return;

            const precision = Number.isInteger(api_base.pip_sizes?.[symbol]) ? api_base.pip_sizes[symbol] : 0;
            const quote = precision > 0 ? Number(tick.quote).toFixed(precision) : String(tick.quote);
            const digit = extractLastDigit(quote, precision);
            if (digit === null) return;

            subscriptionId = data?.subscription?.id || subscriptionId;
            setSubscriptionState('LIVE');
            setDigits(current => [...current, digit].slice(-1000));
            setQuotes(current => [quote, ...current].slice(0, 12));
        });

        api_base.api.send({ ticks: symbol, subscribe: 1, req_id: requestId });

        return () => {
            listener?.unsubscribe?.();
            if (subscriptionId && api_base.api) api_base.api.send({ forget: subscriptionId });
        };
    }, [isConnected, symbol]);

    useEffect(() => {
        if (isConnected) addEvent('WEBSOCKET / Connection established.');
        else {
            setSubscriptionState('DISCONNECTED');
            addEvent('WEBSOCKET / Connection unavailable. Scanner paused.');
        }
    }, [isConnected]);

    const maxCount = Math.max(1, ...analysis.frequencies.map(item => item.count));

    return (
        <main className='don-intel'>
            <header className='don-intel__header'>
                <div>
                    <div className='don-intel__eyebrow'>DONBOTS // MARKET INTELLIGENCE</div>
                    <h1>Digit Intelligence Scanner</h1>
                    <p>Live tick telemetry, distribution analysis and sequence monitoring.</p>
                </div>
                <div className={`don-intel__connection ${isConnected ? 'is-live' : ''}`}>
                    <span className='don-intel__pulse' />
                    {isConnected ? 'DERIV LINK ONLINE' : 'DERIV LINK OFFLINE'}
                </div>
            </header>

            <section className='don-intel__toolbar'>
                <label>
                    MARKET
                    <select value={symbol} onChange={event => setSymbol(event.target.value)}>
                        {MARKETS.map(market => <option key={market.value} value={market.value}>{market.label}</option>)}
                    </select>
                </label>
                <label>
                    ANALYSIS WINDOW
                    <select value={windowSize} onChange={event => setWindowSize(Number(event.target.value))}>
                        {WINDOWS.map(size => <option key={size} value={size}>{size.toLocaleString()} TICKS</option>)}
                    </select>
                </label>
                <label>
                    OVER DIGIT
                    <select value={overThreshold} onChange={event => setOverThreshold(Number(event.target.value))}>
                        {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>OVER {digit} (above {digit})</option>)}
                    </select>
                </label>
                <label>
                    UNDER DIGIT
                    <select value={underThreshold} onChange={event => setUnderThreshold(Number(event.target.value))}>
                        {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>UNDER {digit} (below {digit})</option>)}
                    </select>
                </label>
                <div className='don-intel__stream-state'>
                    <span>STREAM STATUS</span>
                    <strong>{subscriptionState}</strong>
                </div>
                <div className='don-intel__stream-state'>
                    <span>SAMPLE SIZE</span>
                    <strong>{analysis.sampleSize.toLocaleString()} / {windowSize.toLocaleString()}</strong>
                </div>
            </section>

            <section className='don-intel__metrics'>
                <article><span>EVEN DIGITS</span><strong>{analysis.evenCount}</strong><small>{analysis.sampleSize ? (analysis.evenCount / analysis.sampleSize * 100).toFixed(1) : '0.0'}%</small></article>
                <article><span>ODD DIGITS</span><strong>{analysis.oddCount}</strong><small>{analysis.sampleSize ? (analysis.oddCount / analysis.sampleSize * 100).toFixed(1) : '0.0'}%</small></article>
                <article><span>OVER {overThreshold}</span><strong>{overCount}</strong><small>{analysis.sampleSize ? (overCount / analysis.sampleSize * 100).toFixed(1) : '0.0'}% · digits {overThreshold + 1}–9</small></article>
                <article><span>UNDER {underThreshold}</span><strong>{underCount}</strong><small>{analysis.sampleSize ? (underCount / analysis.sampleSize * 100).toFixed(1) : '0.0'}% · digits 0–{underThreshold - 1}</small></article>
                <article><span>LAST DIGIT</span><strong>{analysis.lastDigit ?? '—'}</strong><small>Most recent tick</small></article>
            </section>

            <section className='don-intel__grid'>
                <article className='don-panel don-panel--distribution'>
                    <div className='don-panel__heading'><div><span>01 / DISTRIBUTION</span><h2>Digit frequency map</h2></div><small>BASELINE: 10% EACH</small></div>
                    <div className='don-digit-grid'>
                        {analysis.frequencies.map(item => (
                            <div className='don-digit' key={item.digit} title={`95% Wilson interval: ${item.confidenceLow.toFixed(1)}%–${item.confidenceHigh.toFixed(1)}%. Baseline inside interval: ${item.baselineInsideConfidenceInterval ? 'yes' : 'no'}.`}>
                                <div className='don-digit__top'><b>{item.digit}</b><span>{item.percentage.toFixed(1)}%</span></div>
                                <div className='don-digit__track'><i style={{ height: `${Math.max(3, item.count / maxCount * 100)}%` }} /></div>
                                <small>{item.count} hits · z {item.zScore.toFixed(2)}</small>
                            </div>
                        ))}
                    </div>
                    <p className='don-panel__note'>Observed frequencies describe this sample only. Z-scores and 95% Wilson intervals are exploratory, per-digit statistics; they are not predictive signals. A low-frequency digit is not “due” to appear next.</p>
                </article>

                <article className='don-panel'>
                    <div className='don-panel__heading'><div><span>02 / TICK TAPE</span><h2>Latest quotes</h2></div><small>LIVE FEED</small></div>
                    <div className='don-tape'>
                        {quotes.length ? quotes.map((quote, index) => <div key={`${quote}-${index}`}><span>#{String(index + 1).padStart(2, '0')}</span><b>{quote}</b><em>{extractLastDigit(quote)}</em></div>) : <p>Awaiting incoming ticks…</p>}
                    </div>
                </article>

                <article className='don-panel don-panel--transitions'>
                    <div className='don-panel__heading'><div><span>03 / SEQUENCE MODEL</span><h2>Digit transition matrix</h2></div><small>PREVIOUS → NEXT</small></div>
                    <div className='don-matrix'>
                        <div className='don-matrix__corner'>FROM / TO</div>
                        {Array.from({ length: 10 }, (_, i) => <b key={i}>{i}</b>)}
                        {analysis.transitionCounts.map((row, i) => <React.Fragment key={i}><b>{i}</b>{row.map((value, j) => <span key={j} title={`${i} to ${j}: ${value}`}>{value || '·'}</span>)}</React.Fragment>)}
                    </div>
                </article>

                <article className='don-panel'>
                    <div className='don-panel__heading'><div><span>04 / SYSTEM CONSOLE</span><h2>Live event stream</h2></div><small>REAL EVENTS</small></div>
                    <div className='don-console'>
                        {events.map((event, index) => <p key={index}>{event}</p>)}
                    </div>
                </article>
            </section>
            <footer className='don-intel__footer'>DONBOTS INTELLIGENCE // DATA FROM DERIV TICK STREAM // DESCRIPTIVE ANALYTICS — NOT A PREDICTION ENGINE</footer>
        </main>
    );
};

export default Intelligence;
