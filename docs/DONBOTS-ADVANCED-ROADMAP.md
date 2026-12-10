# DONBOTS Advanced Workstation Roadmap

## Product baseline
DONBOTS remains a Deriv-connected Blockly bot builder. This upgrade extends the existing application; it does not replace OAuth, Blockly, SmartCharts, or the Deriv WebSocket client.

## Safety-first delivery sequence
1. **Risk core:** account-scoped limits, exposure accounting, P/L tracking, cooldown, session stop and unit tests.
2. **Execution boundary:** route every purchase through one risk gateway immediately before the Deriv buy request. The current engine has a direct purchase service; this integration is mandatory before enabling real trading.
3. **Real-account session lock:** start each fresh DONBOTS session locked; unlock only after explicit confirmation. Switching to demo revokes the real unlock. Enforce at the purchase boundary, not only in the UI.
4. **Recovery:** reconcile open contracts and pending purchases after reconnect; never assume a reconnect means a trade did or did not execute.
5. **Workstation shell:** dense graphite terminal UI, live connection state, actual event log, bot lifecycle, risk telemetry and clear warning states. No fabricated terminal output.
6. **Digit scanner:** independent tick subscription, rolling 25/50/100/500/1,000 tick windows, frequency/parity/over-under, transitions, market comparison and sample-size context. Statistical deviations are descriptive, not predictive.
7. **Multi-bot and analytics:** per-bot budgets, shared account cap, duplicate-purchase prevention, trade history and performance reporting.

## Safety invariants
- Demo and real account state must never share a risk budget.
- A missing risk snapshot, unknown account, invalid stake, stale connection or failed reconciliation must fail closed for new purchases.
- Stop-new-trades must not discard already-open contracts; continue tracking them to settlement.
- Real unlock is session-scoped and account-scoped. It is invalidated on logout, session end and any switch to demo.
- Every rejected and accepted purchase decision should be auditable.
- A digit-frequency deviation does not imply that a digit is due to appear.

## Current implementation note
The TypeScript risk engine and digit-analysis library are implemented as isolated modules with unit tests. The digit scanner is available at `/intelligence` and subscribes to the Deriv tick stream. A session-scoped real-account unlock is enforced at the Deriv Bot purchase service and revoked on logout or switching to demo. However, the risk engine itself is not yet wired into purchase decisions, persistent risk snapshots and settlement reconciliation are not implemented, and other possible execution routes still require audit. CI/build and end-to-end tests have not yet been run. Do not treat live trading as fully risk-managed or merge this branch until those gaps are closed.
