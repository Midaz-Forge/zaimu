import type { LoanContractBook } from "@zaimu/finance/loan-contract";
import { sameOwnerRows, writableRows } from "@/components/sharing/ownership";

interface PayableLoan {
	contractBook?: LoanContractBook | null;
	remainingInstallments?: number;
}

/** The receipt is written on the loan, so only offer loans the user can edit, owned by the expense's owner. */
export const payableLoans = <T extends PayableLoan>(loans: readonly T[], account?: object | null) =>
	sameOwnerRows(
		writableRows(loans).filter(loan => (loan.remainingInstallments ?? 0) > 0),
		account,
	);

/** Loan with a standing receipt paid by the transaction; a reversed receipt frees it for another contract. */
export const loanPaidBy = <T extends PayableLoan>(loans: readonly T[], transactionId: string) =>
	loans.find(({ contractBook }) => {
		const reversed = new Set(contractBook?.receipts.map(receipt => receipt.reversesId));
		return contractBook?.receipts.some(
			receipt =>
				receipt.transactionId === transactionId &&
				receipt.kind !== "REVERSAL" &&
				!reversed.has(receipt.id),
		);
	});

/** Date of the contract's latest operation when it is after `date`: contracts only take operations in order. */
export const laterLoanOperation = (loan: PayableLoan | undefined, date: string) => {
	const latest = loan?.contractBook?.versions.at(-1)?.effectiveDate;
	return latest && date < latest ? latest : null;
};
