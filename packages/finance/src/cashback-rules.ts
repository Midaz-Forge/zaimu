import { decimalToUnits, unitsToDecimal } from "./asset-amount";
import type { InstitutionCardRules } from "./institution-card-rules";

/** Payments a rule covers, relative to the institution that offers it. */
export type CashbackPaymentScope = "ANY" | "INSTITUTION" | "INSTITUTION_ACCOUNT" | "INSTITUTION_CARD";
export type CashbackDestinationType = "CASH" | "CHECKING" | "CRYPTO" | "REWARDS" | "SAVINGS";

export interface CashbackRule {
	/** Asset the reward is booked in; absent follows the account that receives it. */
	assetCode?: string | null;
	/** Card tiers the purchase card must belong to; empty covers every tier. */
	cardTiers?: string[];
	/** Adds to the other rules of the institution instead of competing with them. */
	cumulative: boolean;
	destinationType: CashbackDestinationType;
	/** Days until the reward is expected; null credits it with the purchase. */
	estimatedDays: number | null;
	id: string;
	name: string;
	/** Network of a crypto destination. */
	networkId?: string | null;
	paymentScope: CashbackPaymentScope;
	/** Percentage of national purchases (same currency as the payment account or card). */
	rate: number;
	/** Percentage of international purchases (currency other than the account or card); absent uses `rate`. */
	internationalRate?: number;
	/** Store the destination account is restricted to; null keeps it unrestricted. */
	restrictedStore?: string | null;
	/** Names of the stores the rule covers; empty covers every store. */
	stores: string[];
	/** Tags the purchase must have; empty covers every tag. */
	tags?: string[];
}

export interface CashbackPurchase {
	/** Tier of the card that paid; null for account payments and untiered cards. */
	cardTier: string | null;
	/** Institution of the card or account that paid. */
	institutionId: string | null;
	/** Purchase made in a currency other than the card's or account's. */
	international: boolean;
	paidWith: "ACCOUNT" | "CARD";
	store: string | null;
	tags: string[];
}

/** Rate of a rule for a national or international purchase. */
export const cashbackRuleRate = (
	rule: Pick<CashbackRule, "internationalRate" | "rate">,
	international: boolean,
) => (international && rule.internationalRate !== undefined ? rule.internationalRate : rule.rate);

const tagKey = (tag: string) => tag.trim().toLocaleLowerCase("pt-BR");

const covers = (rule: CashbackRule, institutionId: string, purchase: CashbackPurchase) => {
	if (rule.stores.length && !(purchase.store && rule.stores.includes(purchase.store))) return false;
	const tags = rule.tags ?? [];
	if (tags.length) {
		const purchaseTags = new Set(purchase.tags.map(tagKey));
		if (!tags.some(tag => purchaseTags.has(tagKey(tag)))) return false;
	}
	const tiers = rule.cardTiers ?? [];
	if (tiers.length) {
		if (!purchase.cardTier) return false;
		const cardTier = tagKey(purchase.cardTier);
		if (!tiers.some(tier => tagKey(tier) === cardTier)) return false;
	}
	if (rule.paymentScope === "ANY") return true;
	if (purchase.institutionId !== institutionId) return false;
	if (rule.paymentScope === "INSTITUTION") return true;
	return rule.paymentScope === (purchase.paidWith === "CARD" ? "INSTITUTION_CARD" : "INSTITUTION_ACCOUNT");
};

const scopeWeight: Record<CashbackPaymentScope, number> = {
	ANY: 0,
	INSTITUTION: 1,
	INSTITUTION_ACCOUNT: 2,
	INSTITUTION_CARD: 2,
};
const weight = (rule: CashbackRule) =>
	(rule.stores.length ? 20 : 0) +
	(rule.tags?.length ? 8 : 0) +
	(rule.cardTiers?.length ? 4 : 0) +
	scopeWeight[rule.paymentScope];

/**
 * Rules of one institution that reward a purchase: every cumulative one plus the most specific of the others
 * (store, then tags, then card tier, then the narrower payment scope, then the higher rate).
 */
export function matchCashbackRules(
	rules: readonly CashbackRule[],
	institutionId: string,
	purchase: CashbackPurchase,
): CashbackRule[] {
	const matching = rules.filter(rule => covers(rule, institutionId, purchase));
	const [best] = matching
		.filter(rule => !rule.cumulative)
		.toSorted(
			(a, b) =>
				weight(b) - weight(a) ||
				cashbackRuleRate(b, purchase.international) - cashbackRuleRate(a, purchase.international) ||
				a.id.localeCompare(b.id),
		);
	return [...matching.filter(rule => rule.cumulative), ...(best ? [best] : [])];
}

/** A rule that competes with the card's own cashback takes its place on purchases paid with that card. */
export const replacesCardCashback = (rule: CashbackRule, institutionId: string, purchase: CashbackPurchase) =>
	!rule.cumulative && purchase.paidWith === "CARD" && purchase.institutionId === institutionId;

/** Reason a list of names (tags or card tiers) cannot be saved, or null. */
export function nameListProblem(names: readonly string[] | undefined, maxItems: number, maxLength: number) {
	const list = names ?? [];
	if (list.length > maxItems || list.some(name => !name.trim() || name.trim().length > maxLength))
		return "invalid";
	if (new Set(list.map(name => name.trim().toLocaleLowerCase("pt-BR"))).size !== list.length)
		return "duplicate";
	return null;
}

/** Reason a rule cannot be saved, or null. */
export function cashbackRuleProblem(rule: CashbackRule, isCrypto: (assetCode: string) => boolean) {
	if (!rule.name.trim()) return "Informe o nome da regra de cashback";
	const tags = rule.tags ?? [];
	if (tags.length > 20 || tags.some(tag => !tag.trim() || tag.trim().length > 50))
		return "Tag inválida na regra de cashback";
	if (nameListProblem(rule.cardTiers, 20, 40)) return "Nível de cartão inválido na regra de cashback";
	if (rule.restrictedStore !== undefined && rule.restrictedStore !== null && !rule.restrictedStore.trim())
		return "Informe a loja da restrição";
	if (!Number.isFinite(rule.rate) || rule.rate <= 0 || rule.rate > 100)
		return "O cashback deve ser maior que zero e até 100%";
	if (
		rule.internationalRate !== undefined &&
		(!Number.isFinite(rule.internationalRate) ||
			rule.internationalRate <= 0 ||
			rule.internationalRate > 100)
	)
		return "O cashback internacional deve ser maior que zero e até 100%";
	if (
		rule.estimatedDays !== null &&
		(!Number.isInteger(rule.estimatedDays) || rule.estimatedDays < 1 || rule.estimatedDays > 730)
	)
		return "A estimativa deve ficar entre 1 e 730 dias";
	if (rule.destinationType === "CRYPTO") {
		if (!rule.assetCode || !isCrypto(rule.assetCode))
			return "Selecione a criptomoeda recebida na conta Cripto";
		if (!rule.networkId) return "Selecione a rede da conta Cripto";
	} else if ((rule.assetCode && isCrypto(rule.assetCode)) || rule.networkId)
		return "Criptomoedas só podem ser recebidas em contas do tipo Cripto";
	return null;
}

export function cashbackRulesProblem(
	rules: Pick<InstitutionCardRules, "cashbackRules" | "cardTiers"> | null | undefined,
	isCrypto: (assetCode: string) => boolean,
) {
	if (nameListProblem(rules?.cardTiers, 20, 40)) return "Níveis de cartão inválidos";
	const list = rules?.cashbackRules ?? [];
	if (new Set(list.map(rule => rule.id)).size !== list.length) return "Regras de cashback duplicadas";
	for (const rule of list) {
		const problem = cashbackRuleProblem(rule, isCrypto);
		if (problem) return problem;
	}
	return null;
}

/** `amount × part ÷ total`, rounded half up at the asset precision. */
const share = (amount: bigint, part: bigint, total: bigint) => (amount * part * 2n + total) / (total * 2n);

/**
 * Reward units each refund takes back, in order. Rounding is cumulative, so refunds that add up to the whole
 * purchase return exactly the whole reward and what exceeds the purchase takes nothing more.
 */
export function cashbackReversals(
	amount: string,
	assetCode: string,
	totalCents: number,
	refundCents: readonly number[],
): string[] {
	if (totalCents <= 0) return refundCents.map(() => unitsToDecimal(0n, assetCode));
	const units = decimalToUnits(amount, assetCode);
	const total = BigInt(totalCents);
	let refunded = 0n;
	let taken = 0n;
	return refundCents.map(cents => {
		refunded += BigInt(cents);
		const next = share(units, refunded > total ? total : refunded, total);
		const reversal = next - taken;
		taken = next;
		return unitsToDecimal(reversal, assetCode);
	});
}

/** What is still expected of a reward after the refunds of its purchase. */
export function remainingCashback(
	amount: string,
	assetCode: string,
	totalCents: number,
	refundCents: readonly number[],
): string {
	return unitsToDecimal(
		cashbackReversals(amount, assetCode, totalCents, refundCents).reduce(
			(left, reversal) => left - decimalToUnits(reversal, assetCode),
			decimalToUnits(amount, assetCode),
		),
		assetCode,
	);
}
