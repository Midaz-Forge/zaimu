import type { CardNetwork } from "./card-identity";
import type { CashbackRule } from "./cashback-rules";
import type { InstitutionRefundPolicy } from "./credit-refund";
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
/** Invoice rules the institution keeps in its own columns, under the same names. */
export interface InstitutionInvoiceRules {
	creditInstallmentRemainderOnFirst?: boolean | null;
	/** `null` means no known rule: each refund asks. */
	creditRefundLaterStatementPolicy?: InstitutionRefundPolicy | null;
	creditRefundSameStatementPolicy?: InstitutionRefundPolicy | null;
	creditStatementClosingInclusive?: boolean | null;
}
/**
 * What a profile changes in its institution's rules. An absent key follows the institution, including its
 * future changes; a present one replaces it, and `null` states that the profile has none.
 */
export interface InstitutionProfileRules
	extends
		Partial<Omit<InstitutionCardRules, "cardNetwork" | "loan">>,
		Omit<
			InstitutionInvoiceRules,
			"creditInstallmentRemainderOnFirst" | "creditStatementClosingInclusive"
		> {
	cardNetwork?: CardNetwork | null;
	creditInstallmentRemainderOnFirst?: boolean;
	creditStatementClosingInclusive?: boolean;
	/** Merged field by field; `null` makes the conventions unknown. */
	loan?: Partial<InstitutionLoanRules> | null;
}
export interface CardRulesProfile {
	id: string;
	isDefault: boolean;
	creditCardRules?: InstitutionProfileRules | null;
}
type RulesInstitution =
	(InstitutionInvoiceRules & { creditCardRules?: InstitutionCardRules | null }) | null | undefined;
type ProfileChanges = { profileId: string; effectiveDate: string }[];
export const defaultCardRules: InstitutionCardRules = { cashback: null, workingDueDate: false };

export const defaultLoanRules: InstitutionLoanRules = { dayCount: "MONTHLY", workingDueDate: false };

/** The institution's rules with the ones the profile changes on top. */
export function mergeProfileRules(
	institution: InstitutionCardRules | null | undefined,
	profile: InstitutionProfileRules | null | undefined,
): InstitutionCardRules {
	const {
		cardNetwork,
		creditInstallmentRemainderOnFirst: _remainder,
		creditRefundLaterStatementPolicy: _later,
		creditRefundSameStatementPolicy: _same,
		creditStatementClosingInclusive: _closing,
		loan,
		...own
	} = profile ?? {};
	const merged: InstitutionCardRules = { ...defaultCardRules, ...institution, ...own };
	if (cardNetwork) merged.cardNetwork = cardNetwork;
	else if (cardNetwork === null) delete merged.cardNetwork;
	if (loan) merged.loan = { ...defaultLoanRules, ...institution?.loan, ...loan };
	else if (loan === null) merged.loan = null;
	return merged;
}

/** Profile history belongs to the user's institution link, across all its cards. */
function activeProfileRules(
	profiles: CardRulesProfile[] = [],
	changes: ProfileChanges = [],
	date = businessNow().toISOString().slice(0, 10),
) {
	const active = changes
		.filter(change => change.effectiveDate.slice(0, 10) <= date)
		.toSorted((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
		.at(-1);
	const profile =
		profiles.find(item => item.id === active?.profileId) ?? profiles.find(item => item.isDefault);
	return profile?.creditCardRules;
}

export function resolveInstitutionCardRules(
	institution: RulesInstitution,
	profiles?: CardRulesProfile[],
	changes?: ProfileChanges,
	date?: string,
): InstitutionCardRules {
	return mergeProfileRules(institution?.creditCardRules, activeProfileRules(profiles, changes, date));
}

/** Invoice rules of the active profile, in the shape a credit book card keeps them. */
export function resolveInstitutionInvoiceRules(
	institution: RulesInstitution,
	profiles?: CardRulesProfile[],
	changes?: ProfileChanges,
	date?: string,
) {
	const rules: InstitutionInvoiceRules = { ...institution, ...activeProfileRules(profiles, changes, date) };
	return {
		installmentRemainderOnFirst: rules.creditInstallmentRemainderOnFirst ?? false,
		laterStatementRefundPolicy: rules.creditRefundLaterStatementPolicy ?? null,
		sameStatementRefundPolicy: rules.creditRefundSameStatementPolicy ?? null,
		statementClosingInclusive: rules.creditStatementClosingInclusive ?? false,
	};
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
