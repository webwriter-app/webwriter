/** The signal ends one undo group. Aborting it does not roll back the edit. */
export type TransactionDetail = {
    readonly signal: AbortSignal;
};
/** True during a change and until any nested async changes have settled. */
export declare function transactionOpen(host: Element): boolean;
/**
 * Run one undo step. The outermost change dispatches one bubbling, composed
 * ww-transaction. Its signal aborts on completion, failure or disconnection.
 * A synchronous move within the document keeps the transaction open.
 */
export declare function transaction<T>(host: Element, change: () => T): T;
