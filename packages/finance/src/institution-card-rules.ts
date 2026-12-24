import type { CardNetwork } from "./card-identity";
import type { CashbackRule } from "./cashback-rules";
import { businessNow } from "./time-zone";

/** How this lender computes loan schedules. Present only when the lender is known; contracts then skip asking for it. */
export interface InstitutionLoanRules {
	dayCount: "MONTHLY" | "ACTUAL_30";
	workingDueDate: boolean;
}
export interface InstitutionCardRules {
	/** Loan conventions of the lender; null/absent while unknown. */
	loan?: InstitutionLoanRules | null;
	/** Loans are only paid from accounts at the lender itself; absent/false accepts any account. */
	loanPaymentSameInstitution?: boolean;
	/** Network new cards of the institution start with; absent while there is no usual one. */
	cardNetwork?: CardNetwork;
	/** Cashback by store and payment method, on top of the card's own reward. */
	cashbackRules?: CashbackRule[];
	workingDueDate: boolean;
	transitionMode?: "EXTRA_CYCLE" | "NEXT_CYCLE";
	installmentMode?: "PER_CYCLE" | "PER_MONTH";
	cashback: null | {
		kind: "CASHBACK" | "POINTS";
		assetCode?: string;
		rate: number;
		conversionPoints: number | null;
		conversionAmount: number | null;
		yieldPeriod: "MONTHLY" | "YEARLY" | null;
		yieldReferenceRate: number | null;
		yieldReferencePercentage: number | null;
	};
}
export interface CardRulesProfile {
	id: string;
	isDefault: boolean;
	creditCardRules?: InstitutionCardRules | null;
}
export const defaultCardRules: InstitutionCardRules = { cashback: null, workingDueDate: false };

/** Profile history belongs to the user's institution link, across all its cards. */
export function resolveInstitutionCardRules(
	institution: { creditCardRules?: InstitutionCardRules | null } | null | undefined,
	profiles: CardRulesProfile[] = [],
	changes: { profileId: string; effectiveDate: string }[] = [],
	date = businessNow().toISOString().slice(0, 10),
): InstitutionCardRules {
	const active = changes
		.filter(change => change.effectiveDate.slice(0, 10) <= date)
		.toSorted((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
		.at(-1);
	const profile =
		profiles.find(item => item.id === active?.profileId) ?? profiles.find(item => item.isDefault);
	return profile?.creditCardRules ?? institution?.creditCardRules ?? defaultCardRules;
}

export function cardRuleValues(rules: InstitutionCardRules) {
	return {
		cashbackRate: rules.cashback?.rate ?? null,
		cashbackYieldPeriod: rules.cashback?.yieldPeriod ?? null,
		cashbackYieldReferencePercentage: rules.cashback?.yieldReferencePercentage ?? null,
		cashbackYieldReferenceRate: rules.cashback?.yieldReferenceRate ?? null,
		workingDueDate: rules.workingDueDate,
	};
}
