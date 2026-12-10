import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import { contractStatus, info, log } from '../utils/broadcast';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy } from '../utils/helpers';
import { purchaseSuccessful } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';
import { isDemoAccount } from '@/utils/account-helpers';
import { lockRealTradingSession } from '@/risk/real-trading-session';
import { authorizeAndReservePurchase, releaseRejectedPurchase } from '@/risk/risk-runtime';

let delayIndex = 0;
let purchase_reference;

export default Engine =>
    class Purchase extends Engine {
        purchase(contract_type) {
            // Prevent calling purchase twice
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            let riskReservationMade = false;
            let riskStake = 0;
            const sendPurchase = request => {
                const activeAccountId = api_base.account_id || this.accountInfo?.loginid || '';
                if (!api_base.api) throw new Error('Deriv connection is unavailable; purchase blocked.');
                if (isDemoAccount(activeAccountId)) lockRealTradingSession();
                if (!riskReservationMade) {
                    const mode = isDemoAccount(activeAccountId) ? 'demo' : 'real';
                    riskStake = Number(request.price);
                    authorizeAndReservePurchase(activeAccountId, mode, riskStake);
                    riskReservationMade = true;
                }
                return api_base.api.send(request);
            };
            const handlePurchaseFailure = error => {
                const code = error?.error?.code ?? error?.name ?? 'UNKNOWN';
                if (riskReservationMade) {
                    releaseRejectedPurchase(
                        api_base.account_id || this.accountInfo?.loginid || '',
                        isDemoAccount(api_base.account_id || this.accountInfo?.loginid || '') ? 'demo' : 'real',
                        riskStake,
                        code
                    );
                }
                throw error;
            };

            const onSuccess = response => {
                // Don't unnecessarily send a forget request for a purchased contract.
                const { buy } = response;

                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                });

                this.contractId = buy.contract_id;
                this.store.dispatch(purchaseSuccessful());

                if (this.is_proposal_subscription_required) {
                    this.renewProposalsOnPurchase();
                }

                delayIndex = 0;
                log(LogTypes.PURCHASE, { transaction_id: buy.transaction_id });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
            };

            if (this.is_proposal_subscription_required) {
                const { id, askPrice } = this.selectProposal(contract_type);

                const action = () => sendPurchase({ buy: id, price: askPrice, passthrough: { purchase_reference: this.getPurchaseReference() } });

                this.isSold = false;

                contractStatus({
                    id: 'contract.purchase_sent',
                    data: askPrice,
                });

                if (!this.options.timeMachineEnabled) {
                    return doUntilDone(action, [], api_base, ['DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady']).then(onSuccess).catch(handlePurchaseFailure);
                }

                return recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        // if disconnected no need to resubscription (handled by live-api)
                        if (errorCode !== 'DisconnectError') {
                            this.renewProposalsOnPurchase();
                        } else {
                            this.clearProposals();
                        }

                        const unsubscribe = this.store.subscribe(() => {
                            const { scope, proposalsReady } = this.store.getState();
                            if (scope === BEFORE_PURCHASE && proposalsReady) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    ['PriceMoved', 'InvalidContractProposal', 'DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady'],
                    delayIndex++,
                    api_base,
                    ['DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady']
                ).then(onSuccess).catch(handlePurchaseFailure);
            }
            const trade_option = tradeOptionToBuy(contract_type, this.tradeOptions);
            trade_option.passthrough = { purchase_reference: this.getPurchaseReference() };
            const action = () => sendPurchase(trade_option);

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return doUntilDone(action, [], api_base, ['DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady']).then(onSuccess).catch(handlePurchaseFailure);
            }

            return recoverFromError(
                action,
                (errorCode, makeDelay) => {
                    if (errorCode === 'DisconnectError') {
                        this.clearProposals();
                    }
                    const unsubscribe = this.store.subscribe(() => {
                        const { scope } = this.store.getState();
                        if (scope === BEFORE_PURCHASE) {
                            makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                            unsubscribe();
                        }
                    });
                },
                ['PriceMoved', 'InvalidContractProposal', 'DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady'],
                delayIndex++,
                api_base,
                ['DisconnectError', 'TimeoutError', 'NetworkError', 'WebSocketNotReady']
            ).then(onSuccess).catch(handlePurchaseFailure);
        }
        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };
    };
