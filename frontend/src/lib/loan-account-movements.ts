import type { LoanPayment, Transaction } from "./api";

const prefix = "loan-payment:";

/** Entries derived from the loan ledger: they are changed through the loan, not as transactions. */
export const isLoanLedgerEntry = (id: string) => id.startsWith(prefix);

/** Loan ledger records are actual cash outflows, separate from the original loan amount. */
export function loanAccountMovements(
	payments: LoanPayment[],
	lenders?: ReadonlyMap<string, string>,
): Transaction[] {
	return (
		payments
			// Payments backed by a real transaction already appear as that transaction.
			.filter(payment => payment.paidDate && !payment.transactionId)
			.map(payment => ({
				amount: Math.abs(payment.accountAmount ?? payment.totalPaid),
				bookingCurrency: payment.accountCurrency ?? payment.currency ?? "BRL",
				createdAt: payment.paidDate!,
				currency: payment.accountCurrency ?? payment.currency ?? "BRL",
				date: payment.paidDate!,
				description: [
					(payment.accountAmount ?? payment.totalPaid) < 0
						? "Estorno de empréstimo"
						: "Pagamento de empréstimo",
					lenders?.get(payment.loanId),
				]
					.filter(Boolean)
					.join(" - "),
				destinationFinancialAccountId:
					(payment.accountAmount ?? payment.totalPaid) < 0 ? payment.financialAccountId : null,
				id: `${prefix}${payment.id}`,
				originFinancialAccountId:
					(payment.accountAmount ?? payment.totalPaid) < 0 ? null : payment.financialAccountId,
				type: (payment.accountAmount ?? payment.totalPaid) < 0 ? "INCOME" : "EXPENSE",
			}))
	);
}
