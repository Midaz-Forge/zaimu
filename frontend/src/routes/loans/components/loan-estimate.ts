import {
	type LoanContractBook,
	type LoanReference,
	type LoanSimulationInput,
	outstandingLoanSchedule,
	simulateLoanOperation,
} from "@zaimu/finance/loan-contract";
import { formatCurrency } from "./loan-format";

/** The contract's expected amount for an advance, or why there is none. */
export function loanEstimate(book: LoanContractBook, input: LoanSimulationInput, reference?: LoanReference) {
	const count = input.count ?? 0;
	// An incomplete or out-of-range count is reported by "Simular".
	if (!Number.isInteger(count) || count < 1 || count > outstandingLoanSchedule(book).length) return;
	try {
		const { amount, currency, discount } = simulateLoanOperation(book, input, reference);
		const saved = discount > 0 ? ` (desconto de ${formatCurrency(discount, currency)})` : "";
		return `Valor ajustado previsto: ${formatCurrency(amount, currency)}${saved}`;
	} catch (error) {
		return `Sem valor previsto: ${error instanceof Error ? error.message : "erro no cálculo"}`;
	}
}

/** A debit is only informed apart from the amount paid when the account holds another currency. */
export const needsAccountDebit = (accountCurrency: string | null | undefined, loanCurrency: string) =>
	(accountCurrency ?? "BRL") !== loanCurrency;
