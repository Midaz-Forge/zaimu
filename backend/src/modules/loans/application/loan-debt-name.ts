export interface LoanDebtNameSource {
	description: string | null;
	lender: string;
	storeName: string | null;
}

/** Name of the managed debt event. A purchase financed by a store is not presented as a loan. */
export function loanDebtName({ description, lender, storeName }: LoanDebtNameSource) {
	const name = description?.trim() || lender;
	return (storeName?.trim() ? name : `Empréstimo ${name}`).slice(0, 1000);
}
