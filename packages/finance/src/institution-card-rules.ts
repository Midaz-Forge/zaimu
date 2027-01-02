import type { CardNetwork } from "./card-identity";
import type { CashbackRule } from "./cashback-rules";
import type { InstitutionRefundPolicy } from "./credit-refund";
import type { QuoteRounding } from "./loan-contract";
import { businessNow } from "./time-zone";

/** How this lender computes loan schedules. Present only when the lender is known; contracts then skip asking for it. */
export interface InstitutionLoanRules {
	dayCount: "MONTHLY" | "ACTUAL_30";
	/** Present-value quotes rounding; absent follows the default (per installment). */
	quoteRounding?: QuoteRounding;
	workingDueDate: boolean;
}
/** Rules always stored with a value: when it equals the default, only `confirmed` tells it is known. */
export type ConfirmableCardRule = "cashback" | "workingDueDate";
export interface InstitutionCardRules {
	/** Rules known to be equal to the default, instead of merely not informed. */
	confirmed?: ConfirmableCardRule[];
	/** Loan conventions of the lender; null/absent while unknown. */
	loan?: InstitutionLoanRules | null;
	/** Loans are only paid from accounts at the lender itself; absent/false accepts any account. */
	loanPaymentSameInstitution?: boolean;
	/** Network new cards of the institution start with; absent while there is no usual one. */
	cardNetwork?: CardNetwork;
	/** Card tiers the institution offers (e.g. Gold, Platinum); empty while none is organized. */
	cardTiers?: string[];
	/** Cashback by store and payment method, on top of the card's own reward. */
	cashbackRules?: CashbackRule[];
	workingDueDate: boolean;
	transitionMode?: "EXTRA_CYCLE" | "NEXT_CYCLE";
	installmentMode?: "PER_CYCLE" | "PER_MONTH";
	cashback: null | {
		kind: "CASHBACK" | "POINTS";
		assetCode?: string;
		/** Percentage of national purchases (same currency as the card), or points earned at each `spendAmount` of `spendCurrency`. */
		rate: number;
		/** Percentage of international purchases (currency other than the card's); absent uses `rate`. */
		internationalRate?: number;
		/** Points only, always with `spendCurrency`; absent in older rules: each 100 of the card's currency. */
		spendAmount?: number;
		spendCurrency?: string;
		/** Points only: fiat currency the display conversion is expressed in; absent in older rules follows the card's. */
		conversionCurrency?: string;
		conversionPoints: number | null;
		conversionAmount: number | null;
		yieldPeriod: "MONTHLY" | "YEARLY" | null;
		/** Fixed yield percentage per period; replaces the legacy reference fields. */
		yieldFixedRate?: number | null;
		/** Legacy reference-based yield; `yieldFixedRate` replaces it. */
		yieldReferenceRate?: number | null;
		yieldReferencePercentage?: number | null;
	};
}
/** Invoice rules the institution keeps in its own columns, under the same names. */
export interface InstitutionInvoiceRules {
	/** `null` follows the default (`false`), as nobody informed the rule. */
	creditInstallmentRemainderOnFirst?: boolean | null;
	/** `null` means no known rule: each refund asks, starting from `defaultRefundPolicies`. */
	creditRefundLaterStatementPolicy?: InstitutionRefundPolicy | null;
	creditRefundSameStatementPolicy?: InstitutionRefundPolicy | null;
	/** `null` follows the default (`false`), as nobody informed the rule. */
	creditStatementClosingInclusive?: boolean | null;
}
/**
 * What a profile changes in its institution's rules. An absent key follows the institution, including its
 * future changes; a present one replaces it, and `null` states that the profile has none. `cashbackRules`
 * is additive: the profile's rules join the institution's list, and a rule with the same id overrides the
 * institution's rule with that id.
 */
export interface InstitutionProfileRules
	extends
		Partial<Omit<InstitutionCardRules, "cardNetwork" | "confirmed" | "loan">>,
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

export const defaultLoanRules: InstitutionLoanRules = {
	dayCount: "MONTHLY",
	quoteRounding: "PER_INSTALLMENT",
	workingDueDate: false,
};

/** Whether an institution rule is known, instead of following the default because nobody informed it. */
export function isRuleDefined(
	rules: (Partial<InstitutionCardRules> & InstitutionInvoiceRules) | null | undefined,
	rule: Exclude<keyof InstitutionCardRules, "confirmed"> | keyof InstitutionInvoiceRules,
) {
	if (!rules) return false;
	if (rule === "cashback" || rule === "workingDueDate")
		return Boolean(rules[rule]) || Boolean(rules.confirmed?.includes(rule));
	if (rule === "cashbackRules") return Boolean(rules.cashbackRules?.length);
	if (rule === "cardTiers") return Boolean(rules.cardTiers?.length);
	return rules[rule] != null;
}

/** States a confirmable rule; `undefined` returns it to the default. */
export function withCardRule<Rule extends ConfirmableCardRule>(
	rules: InstitutionCardRules,
	rule: Rule,
	value: InstitutionCardRules[Rule] | undefined,
): InstitutionCardRules {
	const { confirmed = [], ...rest } = rules;
	const others = confirmed.filter(item => item !== rule);
	const next = value === defaultCardRules[rule] ? [...others, rule].toSorted() : others;
	return {
		...rest,
		[rule]: value === undefined ? defaultCardRules[rule] : value,
		...(next.length ? { confirmed: next } : {}),
	};
}

/**
 * Institution rules followed by the profile's own additions: a profile rule with the same id replaces the
 * institution's rule in place. Mirrors the SQL resolution in `institutionCardRulesSql`.
 */
export function mergeCashbackRules(
	base: readonly CashbackRule[] | undefined,
	own: readonly CashbackRule[] | undefined,
): CashbackRule[] {
	if (!own?.length) return [...(base ?? [])];
	const ownById = new Map<string, CashbackRule>();
	for (const rule of own) ownById.set(rule.id, rule);
	const baseIds = new Set((base ?? []).map(rule => rule.id));
	return [
		...(base ?? []).map(rule => ownById.get(rule.id) ?? rule),
		...own.filter(rule => !baseIds.has(rule.id)),
	];
}

/** The institution's rules with the ones the profile changes on top; profile cashback rules add to the list. */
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
		cashbackRules,
		loan,
		...own
	} = profile ?? {};
	const merged: InstitutionCardRules = { ...defaultCardRules, ...institution, ...own };
	if (cashbackRules !== undefined)
		merged.cashbackRules = mergeCashbackRules(institution?.cashbackRules, cashbackRules);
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

/** Spending that earns the points of a card reward; empty for cashback and older points rules. */
export function rewardSpending(rules: InstitutionCardRules): {
	cashbackSpendAmount?: number;
	cashbackSpendCurrency?: string;
} {
	const reward = rules.cashback;
	if (reward?.kind !== "POINTS" || !reward.spendAmount || !reward.spendCurrency) return {};
	return { cashbackSpendAmount: reward.spendAmount, cashbackSpendCurrency: reward.spendCurrency };
}

/** International cashback percentage of a card reward; absent while the rule follows the national rate. */
export function rewardInternationalRate(rules: InstitutionCardRules): {
	cashbackInternationalRate?: number;
} {
	const reward = rules.cashback;
	if (reward?.kind !== "CASHBACK" || reward.internationalRate === undefined) return {};
	return { cashbackInternationalRate: reward.internationalRate };
}

/** Yield of a card reward as a fixed percentage per period, reading legacy reference rules too. */
export function rewardYieldRate(
	reward:
		| Pick<
				NonNullable<InstitutionCardRules["cashback"]>,
				"yieldFixedRate" | "yieldReferencePercentage" | "yieldReferenceRate"
		  >
		| null
		| undefined,
) {
	if (!reward) return null;
	if (reward.yieldFixedRate !== undefined && reward.yieldFixedRate !== null) return reward.yieldFixedRate;
	if (reward.yieldReferenceRate == null || reward.yieldReferencePercentage == null) return null;
	return (reward.yieldReferenceRate * reward.yieldReferencePercentage) / 100;
}

export function cardRuleValues(rules: InstitutionCardRules) {
	const yieldRate = rewardYieldRate(rules.cashback);
	return {
		cashbackRate: rules.cashback?.rate ?? null,
		cashbackYieldPeriod: rules.cashback?.yieldPeriod ?? null,
		cashbackYieldReferencePercentage: yieldRate === null ? null : 100,
		cashbackYieldReferenceRate: yieldRate,
		workingDueDate: rules.workingDueDate,
	};
}
