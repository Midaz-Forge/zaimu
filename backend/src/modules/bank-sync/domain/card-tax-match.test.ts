import { expect, test } from "bun:test";
import {
	cardTaxAmountCents,
	type CardTaxPurchase,
	type CardTaxRuleConfig,
	isRecognizedCardTaxFeeName,
	matchCardTaxCharges,
	matchCardTaxRefunds,
	matchesCardTaxDescription,
	withinCardTaxWindow,
} from "./card-tax-match";

const rule: CardTaxRuleConfig = {
	code: "IOF_INTERNATIONAL",
	countryCode: "BR",
	currency: "BRL",
	descriptionPattern: "\\biof\\b",
	descriptionPosition: "CONTAINS",
	exclusionPattern: "\\b(parcel|rotativ|diari|adicional|juros|mora|multa|tarifa)\\w*",
	exclusionPosition: "CONTAINS",
	isActive: true,
	ratePercent: 3.5,
};
const purchase = (changes: Partial<CardTaxPurchase> = {}): CardTaxPurchase => ({
	fees: [],
	id: "purchase",
	purchaseDate: "2026-04-04",
	statementId: "statement",
	totalCents: 3852,
	...changes,
});
const charge = (changes = {}) => ({
	amountCents: 135,
	date: "2026-04-05",
	description: "IOF de compra internacional",
	id: "charge",
	statementId: "statement",
	...changes,
});

test("rounds the rate to cents using the examples from the app", () => {
	expect(cardTaxAmountCents(3852, 3.5)).toBe(135);
	expect(cardTaxAmountCents(8053, 3.5)).toBe(282);
});

test("matches a unique purchase in the same statement on the next business day", () => {
	// 2026-04-04 is a Saturday; Sunday's posting still belongs to the purchase.
	expect(matchCardTaxCharges([charge()], [purchase()], rule)).toEqual([
		{ chargeId: "charge", purchaseId: "purchase" },
	]);
});

test("the fee takes the rule's name, and only the rule's", () => {
	expect(matchCardTaxCharges([charge()], [purchase()], { ...rule, feeName: "IOF" })).toEqual([
		{ chargeId: "charge", feeName: "IOF", purchaseId: "purchase" },
	]);
	expect(matchCardTaxCharges([charge()], [purchase()], { ...rule, feeName: null })).toEqual([
		{ chargeId: "charge", purchaseId: "purchase" },
	]);
});

test("a fee name must be recognised by the rule, so its refund can find it", () => {
	expect(isRecognizedCardTaxFeeName("IOF", rule)).toBe(true);
	expect(isRecognizedCardTaxFeeName("Imposto", rule)).toBe(false);
	expect(isRecognizedCardTaxFeeName("IOF do parcelamento", rule)).toBe(false);
	expect(isRecognizedCardTaxFeeName("IOF internacional", { ...rule, descriptionPosition: "EXACT" })).toBe(
		false,
	);
	expect(isRecognizedCardTaxFeeName("IOF", { ...rule, descriptionPosition: "EXACT" })).toBe(true);
});

test("the pattern matches by default anywhere and respects the chosen position", () => {
	const at = (descriptionPosition: CardTaxRuleConfig["descriptionPosition"], description: string) =>
		matchesCardTaxDescription(description, { ...rule, descriptionPattern: "iof", descriptionPosition });
	expect(at("CONTAINS", "IOF de compra internacional")).toBe(true);
	expect(at("CONTAINS", "compra internacional com IOF")).toBe(true);
	expect(at("STARTS", "IOF de compra internacional")).toBe(true);
	expect(at("STARTS", "compra internacional com IOF")).toBe(false);
	expect(at("ENDS", "compra internacional com IOF")).toBe(true);
	expect(at("ENDS", "IOF de compra internacional")).toBe(false);
	expect(at("EXACT", "IOF")).toBe(true);
	expect(at("EXACT", "IOF de compra internacional")).toBe(false);
});

test("the exclusion pattern also respects its position", () => {
	const excluded = (exclusionPosition: CardTaxRuleConfig["exclusionPosition"], description: string) =>
		!matchesCardTaxDescription(description, {
			...rule,
			descriptionPattern: "iof",
			descriptionPosition: "CONTAINS",
			exclusionPattern: "parcel",
			exclusionPosition,
		});
	expect(excluded("CONTAINS", "IOF parcelado")).toBe(true);
	expect(excluded("ENDS", "IOF parcelado")).toBe(false);
	expect(excluded("STARTS", "parcelamento IOF")).toBe(true);
});

test("accepts the same day and up to the next business day, rejects earlier or later charges", () => {
	expect(withinCardTaxWindow("2026-04-06", "2026-04-06")).toBe(true);
	// Monday purchase: Tuesday is the next business day.
	expect(withinCardTaxWindow("2026-04-06", "2026-04-07")).toBe(true);
	expect(withinCardTaxWindow("2026-04-06", "2026-04-08")).toBe(false);
	// Friday purchase reaches Monday, not Tuesday.
	expect(withinCardTaxWindow("2026-04-03", "2026-04-06")).toBe(true);
	expect(withinCardTaxWindow("2026-04-03", "2026-04-07")).toBe(false);
	expect(withinCardTaxWindow("2026-04-04", "2026-04-03")).toBe(false);
});

test("requires the statement, exact value within one cent and no existing IOF fee", () => {
	expect(matchCardTaxCharges([charge()], [purchase({ statementId: "other" })], rule)).toEqual([]);
	expect(matchCardTaxCharges([charge({ amountCents: 137 })], [purchase()], rule)).toEqual([]);
	expect(matchCardTaxCharges([charge()], [purchase({ totalCents: 4000 })], rule)).toEqual([]);
	expect(matchCardTaxCharges([charge()], [purchase({ totalCents: 5000 })], rule)).toEqual([]);
	expect(
		matchCardTaxCharges(
			[charge()],
			[purchase({ fees: [{ amountCents: 135, name: "IOF INTERNACIONAL" }], totalCents: 3987 })],
			rule,
		),
	).toEqual([]);
	// Another fixed fee is part of the total, not of the tax base.
	expect(
		matchCardTaxCharges(
			[charge()],
			[purchase({ fees: [{ amountCents: 100, name: "Tarifa" }], totalCents: 3952 })],
			rule,
		),
	).toEqual([{ chargeId: "charge", purchaseId: "purchase" }]);
});

test("leaves ambiguity to the user and ignores non-1:1 tax lines", () => {
	expect(matchCardTaxCharges([charge()], [purchase(), purchase({ id: "twin" })], rule)).toEqual([]);
	expect(matchCardTaxCharges([charge(), charge({ id: "twin" })], [purchase()], rule)).toEqual([]);
	for (const description of [
		"IOF ADICIONAL PARCELADO",
		"IOF DIARIO PARCELADO",
		"IOF ROTATIVO",
		"IOF do parcelamento",
		"Juros de rotativo",
	])
		expect(matchCardTaxCharges([charge({ description })], [purchase()], rule)).toEqual([]);
});

test("inactive or non-matching rules never match", () => {
	expect(matchCardTaxCharges([charge()], [purchase()], { ...rule, isActive: false })).toEqual([]);
	expect(matchCardTaxCharges([charge({ description: "Tarifa bancária" })], [purchase()], rule)).toEqual([]);
});

test("an IOF refund is matched through the purchase's IOF fee, never the rate alone", () => {
	const refund = {
		amountCents: 135,
		date: "2026-04-20",
		description: "ESTORNO IOF DE COMPRA INTERNACIONAL",
		id: "refund",
	};
	const withFee = purchase({
		fees: [{ amountCents: 135, name: "IOF de compra internacional" }],
		totalCents: 3987,
	});
	expect(matchCardTaxRefunds([refund], [withFee], rule)).toEqual([
		{ purchaseId: "purchase", refundId: "refund" },
	]);
	// A purchase whose principal would produce the same 3.5% is not a candidate without the fee.
	expect(matchCardTaxRefunds([refund], [purchase()], rule)).toEqual([]);
	expect(
		matchCardTaxRefunds(
			[refund],
			[
				withFee,
				purchase({
					fees: [{ amountCents: 135, name: "IOF de compra internacional" }],
					id: "twin",
					totalCents: 3987,
				}),
			],
			rule,
		),
	).toEqual([]);
	// Outside the refund window (more than six months) the fee does not match.
	expect(matchCardTaxRefunds([{ ...refund, date: "2027-01-01" }], [withFee], rule)).toEqual([]);
});
