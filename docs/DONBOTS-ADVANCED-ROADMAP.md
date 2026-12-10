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

## Current implementation status

### Implemented on the feature branch
- Central purchase gateway validates account/mode, real-session unlock, portfolio reconciliation and account-specific risk limits before sending Deriv buy requests.
- Session and daily loss checks reserve the full stake against remaining loss budget; open exposure is reserved before send and released only after a settlement or a known definitive rejection.
- Daily P/L and open exposure persist in local browser storage; session counters and audit trail are scoped to the current browser tab/session. Corrupt or unavailable risk storage fails closed.
- Real unlock is held in JavaScript memory only, so a page reload/new tab starts locked. Account changes, demo selection and logout revoke it.
- Real-account execution requires a fresh authenticated Deriv `portfolio` response. The Risk Control Center fetches open positions, sums their buy prices and reconciles exposure before permitting live unlock.
- Ambiguous disconnect/timeout errors are not blindly retried. Known definitive Deriv rejection codes can release a reserved stake.
- Completed contracts feed P/L and settlement data into the risk runtime with contract-ID deduplication.
- Digit scanner at `/intelligence`; Risk Control Center at `/risk-control`.
- CI workflow runs type-check, unit tests and production build; diagnostic logs are uploaded on failure.

### Release gates still open
1. Run CI against the final feature-branch head after the latest changes.
2. Demo-account end-to-end test: account switching, scanner feed, bot purchase, contract settlement and daily/session limits.
3. Disconnect immediately before/after buy; verify no duplicate purchase and that ambiguous exposure remains reserved until reconciled.
4. Validate Deriv OAuth app scopes and registered redirect URL in the actual deployed environment.
5. Add a server-side enforcement/persistence layer if risk limits must be tamper-resistant or shared across browser tabs/devices. The current safeguards are browser-side and can be bypassed by a user who directly manipulates the runtime or calls the Deriv API outside DONBOTS.
6. Complete portfolio recovery/reconciliation tests for multiple open contracts and account switching.

## Current implementation note
The TypeScript risk engine and digit-analysis library are implemented as isolated modules with unit tests. The digit scanner is available at `/intelligence` and subscribes to the Deriv tick stream. A session-scoped real-account unlock is enforced at the Deriv Bot purchase service and revoked on logout or switching to demo. However, the risk engine itself is not yet wired into purchase decisions, persistent risk snapshots and settlement reconciliation are not implemented, and other possible execution routes still require audit. CI/build and end-to-end tests have not yet been run. Do not treat live trading as fully risk-managed or merge this branch until those gaps are closed.
