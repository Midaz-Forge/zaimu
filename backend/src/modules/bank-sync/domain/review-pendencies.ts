/** Why a bank sync record waits in a review instead of having been approved on its own. */
export type SyncPendency =
	| "ANTICIPATION_WITHOUT_ORIGINAL"
	| "BANK_CHANGED_ENTRY"
	| "CONFIRMATION"
	| "EDITED"
	| "FOREIGN_CURRENCY"
	| "INVOICE_PAYMENT"
	| "LINKED_TO_REFUND"
	| "MISSING_CALENDAR"
	| "MISSING_CURRENCY"
	| "MISSING_INSTALLMENTS"
	| "MISSING_PURCHASE_DATE"
	| "MISSING_TOTAL"
	| "POCKET_TRANSFER"
	| "POSSIBLE_DUPLICATE"
	| "REFUND";

export interface ReviewPendencyFacts {
	/** An anticipation a pending refund absorbs: approving the refund is the only thing left to do with it. */
	absorbedByRefund?: boolean;
	/** The record already had an entry: the draft is the bank's correction of it. */
	bankChangedEntry: boolean;
	/** An anticipation whose original purchase is not linked yet. */
	anticipationWithoutOriginal?: boolean;
	duplicated: boolean;
	edited?: boolean;
	foreignCurrency: boolean;
	invoicePayment: boolean;
	/** The bank data the record still lacks. */
	missing: readonly string[];
	pocketTransfer?: boolean;
	refund: boolean;
}

const missingData: Record<string, SyncPendency> = {
	calendar: "MISSING_CALENDAR",
	currency: "MISSING_CURRENCY",
	installments: "MISSING_INSTALLMENTS",
	purchaseDate: "MISSING_PURCHASE_DATE",
	total: "MISSING_TOTAL",
};

/** Never empty: a draft with nothing identified (e.g. refused by a financial rule) still asks for confirmation. */
export function reviewPendencies(facts: ReviewPendencyFacts): SyncPendency[] {
	if (facts.absorbedByRefund) return ["LINKED_TO_REFUND"];
	const found: (SyncPendency | false | undefined)[] = [
		facts.bankChangedEntry && "BANK_CHANGED_ENTRY",
		...facts.missing.map(field => missingData[field]),
		facts.foreignCurrency && "FOREIGN_CURRENCY",
		facts.refund && "REFUND",
		facts.anticipationWithoutOriginal && "ANTICIPATION_WITHOUT_ORIGINAL",
		facts.invoicePayment && "INVOICE_PAYMENT",
		facts.pocketTransfer && "POCKET_TRANSFER",
		facts.duplicated && "POSSIBLE_DUPLICATE",
		facts.edited && "EDITED",
	];
	const pendencies = [...new Set(found.filter(pendency => !!pendency))];
	return pendencies.length ? pendencies : ["CONFIRMATION"];
}
