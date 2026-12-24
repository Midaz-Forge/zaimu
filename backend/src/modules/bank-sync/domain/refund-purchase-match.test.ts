import { describe, expect, test } from "bun:test";
import {
	type MatchableRefund,
	matchAnticipatedRefunds,
	matchRefundPurchases,
	type RefundablePurchase,
} from "./refund-purchase-match";

const refund = (changes: Partial<MatchableRefund> = {}): MatchableRefund => ({
	amountCents: 10000,
	date: "2026-06-20",
	id: "refund",
	storeNames: new Set(["loja"]),
	taxId: "11222333000181",
	...changes,
});
const purchase = (changes: Partial<RefundablePurchase> = {}): RefundablePurchase => ({
	date: "2026-06-01",
	id: "purchase",
	pending: false,
	refundableCents: 10000,
	storeName: null,
	taxId: "11222333000181",
	totalCents: 10000,
	...changes,
});
const match = [{ purchaseId: "purchase", refundId: "refund" }];

describe("matchRefundPurchases", () => {
	test("accepts the same company, its branches, or a store name the CNPJ is known by", () => {
		expect(matchRefundPurchases([refund()], [purchase()])).toEqual(match);
		expect(matchRefundPurchases([refund()], [purchase({ taxId: "11222333000262" })])).toEqual(match);
		expect(matchRefundPurchases([refund()], [purchase({ storeName: " LOJA ", taxId: null })])).toEqual(
			match,
		);
		expect(matchRefundPurchases([refund()], [purchase({ date: "2026-06-20" })])).toEqual(match);
	});

	test("rejects another store, value, balance or a later purchase", () => {
		for (const changes of [
			{ taxId: "99999999000191" },
			{ taxId: null },
			{ totalCents: 10001 },
			{ refundableCents: 9999 },
			{ date: "2026-06-21" },
		])
			expect(matchRefundPurchases([refund()], [purchase(changes)])).toEqual([]);
	});

	test("leaves ambiguity to the user", () => {
		expect(matchRefundPurchases([refund()], [purchase(), purchase({ id: "other" })])).toEqual([]);
		expect(
			matchRefundPurchases([refund()], [purchase(), purchase({ id: "other", pending: true })]),
		).toEqual([]);
		expect(matchRefundPurchases([refund()], [purchase({ pending: true })])).toEqual([]);
		expect(matchRefundPurchases([refund(), refund({ id: "twin" })], [purchase()])).toEqual([]);
	});
});

test("pairs an anticipated tail by the real sum of the installments, leaving doubts to the review", () => {
	const refund = {
		amountCents: 432889,
		batchId: "april",
		date: "2026-04-08",
		id: "refund",
		storeNames: new Set(["olx"]),
		taxId: null,
	};
	const purchase = {
		date: "2026-04-04",
		id: "plan",
		installmentAmountsCents: Array<number>(6).fill(72149),
		storeName: "OLX",
		taxId: null,
	};
	const drafts = [2, 3, 4, 5, 6].map(installmentNumber => ({
		amountCents: 72148,
		batchId: "april",
		date: "2026-04-04",
		id: `draft-${installmentNumber}`,
		installmentNumber,
		installments: 6,
		storeNames: new Set(["olx"]),
		taxId: null,
	}));
	expect(matchAnticipatedRefunds([refund], [purchase], drafts)).toEqual([
		{ parts: drafts, purchaseId: "plan", refundId: "refund" },
	]);
	for (const [refunds, purchases, parts] of [
		[[{ ...refund, amountCents: 432888 }], [purchase], drafts],
		[[{ ...refund, date: "2026-04-03" }], [purchase], drafts],
		[[{ ...refund, batchId: "may" }], [purchase], drafts],
		[[refund], [purchase], drafts.slice(0, -1)],
		[[refund], [purchase], [...drafts, { ...drafts[0]!, id: "again" }]],
		[[refund], [purchase, { ...purchase, id: "twin" }], drafts],
		[[refund, { ...refund, id: "second" }], [purchase], drafts],
		[[refund], [{ ...purchase, storeName: "Outra" }], drafts],
	] as const)
		expect(matchAnticipatedRefunds(refunds, purchases, parts)).toEqual([]);
});
