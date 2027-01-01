import { type LoanReference, simulateLoanOperation } from "@zaimu/finance/loan-contract";
import type { Loan } from "@/lib/api";
import type { MoneyPosition } from "@/lib/consolidated-money";

export interface ActiveLoansSummary {
	/** Sum of every pending installment. */
	installmentAmount: MoneyPosition[];
	/** Sum of the installments still pending, one per month. */
	remainingInstallments: number;
	/** Sum of the amounts still due to settle each contract today. */
	remainingPrincipal: MoneyPosition[];
	/** Total still due across the active loans. */
	remainingTotal: MoneyPosition[];
}

export const loanRemainingInstallments = (loan: Loan) => loan.remainingInstallments ?? loan.totalInstallments;

/**
 * Amount needed to settle the loan today: the contract's payoff convention when there is a contract
 * (whole-month balance, present value under the loan's day count or the full installments when there
 * is no discount), otherwise the unpaid principal. Indexed contracts need the reference rates; without
 * them the unpaid principal is the estimate.
 */
export function loanPayoffAmount(loan: Loan, today: string, reference?: LoanReference): number {
	if (loan.contractBook) {
		try {
			const { amount } = simulateLoanOperation(
				loan.contractBook,
				{ date: today, mode: "PAYOFF" },
				reference,
			);
			if (Number.isFinite(amount)) return amount;
		} catch {
			// Indexed contract without reference rates: fall back to the unpaid principal.
		}
	}
	return loan.remainingPrincipal ?? loan.principalAmount;
}

const groupByCurrency = (rows: { amount: number; currency: string }[]): MoneyPosition[] => {
	const totals = new Map<string, number>();
	for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amount);
	return [...totals].map(([currency, amount]) => ({ amount, currency }));
};

/** Totals shown on the loans screen, computed over the active loans only. */
export function summarizeActiveLoans(
	loans: Loan[],
	today: string,
	reference?: LoanReference,
): ActiveLoansSummary {
	const currencyOf = (loan: Loan) => loan.currency ?? "BRL";
	return {
		installmentAmount: groupByCurrency(
			loans.map(loan => ({ amount: loan.installmentAmount, currency: currencyOf(loan) })),
		),
		remainingInstallments: loans.reduce((sum, loan) => sum + loanRemainingInstallments(loan), 0),
		remainingPrincipal: groupByCurrency(
			loans.map(loan => ({
				amount: loanPayoffAmount(loan, today, reference),
				currency: currencyOf(loan),
			})),
		),
		remainingTotal: groupByCurrency(
			loans.map(loan => ({
				amount: loan.remainingTotal ?? loanRemainingInstallments(loan) * loan.installmentAmount,
				currency: currencyOf(loan),
			})),
		),
	};
}
