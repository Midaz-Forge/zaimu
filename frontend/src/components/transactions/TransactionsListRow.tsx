import { memo, type ReactNode } from "react";
import { useLoanDisbursementIds, useLoanPaymentTransactionIds } from "@/hooks/use-loan-disbursement-ids";
import type { Transaction } from "@/lib/api";
import { formatLocalTime } from "@/lib/date";
import { isLoanLedgerEntry } from "@/lib/loan-account-movements";
import { StatementTime } from "./StatementRow";
import { TransactionListItem } from "./TransactionListItem";

interface TransactionsListRowProps {
	deleting: boolean;
	onDeleteTransaction: (transaction: Transaction) => void | Promise<void>;
	onEditTransaction: (transaction: Transaction) => void;
	perspectiveAccountId?: string;
	showOwner?: boolean;
	transaction: Transaction;
	transactionMetadata?: (transaction: Transaction) => ReactNode;
}

/**
 * One statement row. Memoized so that unrelated parent state (open dialogs, pagination flags,
 * filters being typed) does not re-render every loaded row: only a changed transaction, pending
 * state or callback identity re-renders it, so callers should pass stable callbacks.
 */
export const TransactionsListRow = memo(function TransactionsListRow({
	deleting,
	onDeleteTransaction,
	onEditTransaction,
	perspectiveAccountId,
	showOwner,
	transaction,
	transactionMetadata,
}: TransactionsListRowProps) {
	const isLoanCredit = useLoanDisbursementIds().has(transaction.id);
	const isSynced = transaction.isSynced ?? Boolean(transaction.externalIds?.length);
	const isSyncedLoanPayment = useLoanPaymentTransactionIds().has(transaction.id) && isSynced;
	const time = formatLocalTime(transaction.time);
	const isLedgerEntry = isLoanLedgerEntry(transaction.id);
	return (
		<TransactionListItem
			className="transition-colors hover:bg-white/[.03]"
			deleting={deleting}
			forceCompactActions
			layout="statement"
			metadataPrefix={
				transactionMetadata?.(transaction) ??
				(time ? <StatementTime>{time}</StatementTime> : undefined)
			}
			// The loan contract owns its disbursement credit, and the bank vouches for a synced loan payment.
			onDelete={
				isLoanCredit || isLedgerEntry || isSyncedLoanPayment
					? undefined
					: () => onDeleteTransaction(transaction)
			}
			onEdit={isLedgerEntry ? undefined : () => onEditTransaction(transaction)}
			perspectiveAccountId={perspectiveAccountId}
			showOwner={showOwner}
			transaction={transaction}
		/>
	);
});
