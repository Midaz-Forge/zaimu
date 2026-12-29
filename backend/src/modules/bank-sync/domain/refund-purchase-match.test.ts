import { describe, expect, test } from "bun:test";
import { type MatchableRefund, matchRefundPurchases, type RefundablePurchase } from "./refund-purchase-match";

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
		expect(matchRefundPurchases([refund()], [purchase({ date: "2025-12-20" })])).toEqual(match);
	});

	test("rejects purchases made more than six months before the refund", () => {
		expect(matchRefundPurchases([refund()], [purchase({ date: "2025-12-19" })])).toEqual([]);
	});

	test("accepts a principal refund when fixed fees are refunded separately", () => {
		expect(
			matchRefundPurchases(
				[refund({ amountCents: 8000 })],
				[purchase({ principalCents: 8000, totalCents: 8280 })],
			),
		).toEqual(match);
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
