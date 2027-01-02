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
	/** Cashback rules by store, tag, card tier and payment method. */
	cashbackRules?: CashbackRule[];
	/** Global yield of cashback rewards, in percentage per period; null/absent means no yield. */
	cashbackYield?: CashbackYield | null;
	workingDueDate: boolean;
	transitionMode?: "EXTRA_CYCLE" | "NEXT_CYCLE";
	installmentMode?: "PER_CYCLE" | "PER_MONTH";
	/** Points reward of the card; cashback is configured only through `cashbackRules`. */
	cashback: null | {
		kind: "POINTS";
		assetCode?: string;
		/** Points earned at each `spendAmount` of `spendCurrency`. */
		rate: number;
		/** Absent in older rules: each 100 of the card's currency. */
		spendAmount?: number;
		spendCurrency?: string;
		/** Fiat currency the display conversion is expressed in; absent in older rules follows the card's. */
		conversionCurrency?: string;
		conversionPoints: number | null;
		conversionAmount: number | null;
	};
}
/** Global yield settings of cashback rewards. */
export interface CashbackYield {
	fixedRate: number;
	period: "MONTHLY" | "YEARLY";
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
export const defaultCardRules: InstitutionCardRules = {
	cashback: null,
	cashbackYield: null,
	workingDueDate: false,
};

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
	if (rule === "cashbackYield") return rules.cashbackYield != null;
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
	return normalizeInstitutionCardRules(merged);
}

export const LEGACY_CARD_CASHBACK_RULE_ID = "institution-cashback";

interface LegacyCardCashback {
	assetCode?: string;
	internationalRate?: number;
	kind?: string;
	rate?: number;
	yieldFixedRate?: number | null;
	yieldPeriod?: "MONTHLY" | "YEARLY" | null;
	yieldReferencePercentage?: number | null;
	yieldReferenceRate?: number | null;
}

function legacyCashbackYield(reward: LegacyCardCashback): CashbackYield | null {
	if (!reward.yieldPeriod) return null;
	const fixedRate =
		reward.yieldFixedRate !== undefined && reward.yieldFixedRate !== null
			? reward.yieldFixedRate
			: reward.yieldReferenceRate != null && reward.yieldReferencePercentage != null
				? (reward.yieldReferenceRate * reward.yieldReferencePercentage) / 100
				: null;
	return fixedRate !== null && fixedRate > 0 ? { fixedRate, period: reward.yieldPeriod } : null;
}

/** Converts a legacy card cashback reward into the default cashback rule of the institution. */
export function normalizeInstitutionCardRules(
	rules: InstitutionCardRules | null | undefined,
): InstitutionCardRules {
	if (!rules) return { ...defaultCardRules };
	const raw = rules.cashback as unknown as LegacyCardCashback | null | undefined;
	if (raw?.kind !== "CASHBACK") return rules;
	const legacyYield = legacyCashbackYield(raw);
	const rule: CashbackRule = {
		assetCode: raw.assetCode ?? null,
		cumulative: false,
		destinationType: "REWARDS",
		estimatedDays: null,
		id: LEGACY_CARD_CASHBACK_RULE_ID,
		name: "Cashback padrão",
		paymentScope: "INSTITUTION_CARD",
		rate: raw.rate ?? 0,
		restrictedStore: null,
		stores: [],
		...(raw.internationalRate !== undefined ? { internationalRate: raw.internationalRate } : {}),
	};
	const { cashback: _legacy, ...rest } = rules;
	const existing = rest.cashbackRules ?? [];
	const cashbackRules = existing.some(item => item.id === rule.id) ? existing : [...existing, rule];
	return {
		...rest,
		cashback: null,
		cashbackRules,
		...(legacyYield && rest.cashbackYield === undefined ? { cashbackYield: legacyYield } : {}),
	};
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

/** Global yield settings of cashback rewards; null while they do not yield. */
export function cashbackYieldOf(rules: InstitutionCardRules | null | undefined) {
	return rules?.cashbackYield ?? null;
}

export function cardRuleValues(rules: InstitutionCardRules) {
	return {
		cashbackRate: rules.cashback?.rate ?? null,
		cashbackYieldPeriod: null,
		cashbackYieldReferencePercentage: null,
		cashbackYieldReferenceRate: null,
		workingDueDate: rules.workingDueDate,
	};
}
