import { refundPurchaseWithinWindow } from "@zaimu/finance/credit-refund";
import { DEFAULT_PATTERN_POSITION, type PatternPosition } from "../../../../../shared/pattern-position";

/** Jurisdiction rule for matching a card tax line to the purchase that generated it. */
export interface CardTaxRuleConfig {
	code: string;
	countryCode: string;
	currency: string;
	descriptionPattern: string;
	descriptionPosition: PatternPosition;
	exclusionPattern?: string | null;
	exclusionPosition: PatternPosition;
	/** Name the fee receives on the purchase; without it the bank's description is kept. */
	feeName?: string | null;
	isActive: boolean;
	ratePercent: number;
}
export interface CardTaxCharge {
	id: string;
	amountCents: number;
	date: string;
	description: string;
	statementId: string;
}
export interface CardTaxPurchase {
	id: string;
	purchaseDate: string;
	statementId: string;
	totalCents: number;
	fees: { amountCents: number; name: string }[];
	/** A fee whose value cannot be expressed as a fixed cent amount makes the principal unknown. */
	hasNonFixedFee?: boolean;
}
export interface CardTaxRefund {
	id: string;
	amountCents: number;
	date: string;
	description: string;
}

export const IOF_INTERNATIONAL_CODE = "IOF_INTERNATIONAL";

/** Descriptions arrive with accents, punctuation and bank-specific casing; matching ignores them. */
export function normalizeCardTaxText(value: string) {
	return value
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}
/** The regular expression source anchored where the position asks; the pattern itself is otherwise unchanged. */
export function cardTaxPatternSource(pattern: string, position: PatternPosition = DEFAULT_PATTERN_POSITION) {
	if (position === "EXACT") return `^(?:${pattern})$`;
	if (position === "STARTS") return `^(?:${pattern})`;
	if (position === "ENDS") return `(?:${pattern})$`;
	return pattern;
}
function matchesPattern(
	pattern: string,
	value: string,
	position: PatternPosition = DEFAULT_PATTERN_POSITION,
) {
	try {
		return new RegExp(cardTaxPatternSource(pattern, position), "iu").test(value);
	} catch {
		return false;
	}
}
function matchesCardTaxPatterns(
	value: string,
	rule: Pick<
		CardTaxRuleConfig,
		"descriptionPattern" | "descriptionPosition" | "exclusionPattern" | "exclusionPosition"
	>,
) {
	const text = normalizeCardTaxText(value);
	if (!matchesPattern(rule.descriptionPattern, text, rule.descriptionPosition)) return false;
	return !(rule.exclusionPattern && matchesPattern(rule.exclusionPattern, text, rule.exclusionPosition));
}
/** A charge or refund line of this rule. Parcelamento, rotativo and other non-1:1 lines are excluded. */
export function matchesCardTaxDescription(
	description: string,
	rule: Pick<
		CardTaxRuleConfig,
		"descriptionPattern" | "descriptionPosition" | "exclusionPattern" | "exclusionPosition" | "isActive"
	>,
) {
	return rule.isActive && matchesCardTaxPatterns(description, rule);
}
/**
 * Refunds and repeated charges find the fee by its name, so a standard name must be recognised by the rule's own
 * patterns, even while the rule is inactive.
 */
export function isRecognizedCardTaxFeeName(
	feeName: string,
	rule: Pick<
		CardTaxRuleConfig,
		"descriptionPattern" | "descriptionPosition" | "exclusionPattern" | "exclusionPosition"
	>,
) {
	return matchesCardTaxPatterns(feeName, rule);
}
export function cardTaxAmountCents(baseCents: number, ratePercent: number) {
	return Math.round((baseCents * ratePercent) / 100);
}
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
function nextBusinessDay(date: string) {
	const day = new Date(`${date}T00:00:00Z`);
	do day.setUTCDate(day.getUTCDate() + 1);
	while (day.getUTCDay() === 0 || day.getUTCDay() === 6);
	return day.toISOString().slice(0, 10);
}
/**
 * The tax is booked with the purchase or on the next business day. The window ends on the first business day
 * after the purchase, so a Friday purchase includes the weekend and the following Monday.
 */
export function withinCardTaxWindow(purchaseDate: string, chargeDate: string) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) || !/^\d{4}-\d{2}-\d{2}$/.test(chargeDate)) return false;
	if (dayNumber(chargeDate) < dayNumber(purchaseDate)) return false;
	return chargeDate <= nextBusinessDay(purchaseDate);
}
const fixedFeeCents = (purchase: CardTaxPurchase) =>
	purchase.fees.reduce((sum, fee) => sum + fee.amountCents, 0);

/**
 * Pairs each IOF-like charge with a purchase of the same statement when the rate applies to the principal
 * within one cent, the date window holds and both sides have a single possible claim. Ambiguity stays manual.
 */
export function matchCardTaxCharges(
	charges: readonly CardTaxCharge[],
	purchases: readonly CardTaxPurchase[],
	rule: CardTaxRuleConfig,
) {
	const matching = charges.filter(
		charge => charge.amountCents > 0 && matchesCardTaxDescription(charge.description, rule),
	);
	const candidates = new Map<string, string[]>();
	for (const charge of matching) {
		const ids = purchases
			.filter(purchase => {
				if (purchase.statementId !== charge.statementId) return false;
				if (purchase.hasNonFixedFee || purchase.totalCents <= 0) return false;
				if (!withinCardTaxWindow(purchase.purchaseDate, charge.date)) return false;
				if (purchase.fees.some(fee => matchesCardTaxDescription(fee.name, rule))) return false;
				const base = purchase.totalCents - fixedFeeCents(purchase);
				if (base <= 0) return false;
				return Math.abs(cardTaxAmountCents(base, rule.ratePercent) - charge.amountCents) <= 1;
			})
			.map(purchase => purchase.id);
		candidates.set(charge.id, ids);
	}
	const claims = new Map<string, number>();
	for (const ids of candidates.values()) for (const id of ids) claims.set(id, (claims.get(id) ?? 0) + 1);
	const matches: { chargeId: string; feeName?: string; purchaseId: string }[] = [];
	for (const [chargeId, ids] of candidates)
		if (ids.length === 1 && claims.get(ids[0]!) === 1)
			matches.push({
				chargeId,
				purchaseId: ids[0]!,
				...(rule.feeName && { feeName: rule.feeName }),
			});
	return matches;
}

/**
 * A refunded IOF is checked against the fee already attached to the refunded purchase, never inferred from the
 * tax rate alone. Only a unique purchase carrying that exact fee within the refund window matches.
 */
export function matchCardTaxRefunds(
	refunds: readonly CardTaxRefund[],
	purchases: readonly CardTaxPurchase[],
	rule: CardTaxRuleConfig,
) {
	const matching = refunds.filter(
		refund => refund.amountCents > 0 && matchesCardTaxDescription(refund.description, rule),
	);
	const candidates = new Map<string, string[]>();
	for (const refund of matching) {
		const ids = purchases
			.filter(
				purchase =>
					refundPurchaseWithinWindow(purchase.purchaseDate, refund.date) &&
					purchase.fees.some(
						fee =>
							fee.amountCents === refund.amountCents &&
							matchesCardTaxDescription(fee.name, rule),
					),
			)
			.map(purchase => purchase.id);
		candidates.set(refund.id, ids);
	}
	const claims = new Map<string, number>();
	for (const ids of candidates.values()) for (const id of ids) claims.set(id, (claims.get(id) ?? 0) + 1);
	const matches: { purchaseId: string; refundId: string }[] = [];
	for (const [refundId, ids] of candidates)
		if (ids.length === 1 && claims.get(ids[0]!) === 1) matches.push({ purchaseId: ids[0]!, refundId });
	return matches;
}
