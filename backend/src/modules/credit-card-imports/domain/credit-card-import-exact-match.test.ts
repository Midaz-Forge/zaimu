import { expect, test } from "bun:test";
import { findExactPurchaseMatch } from "./credit-card-import-reconciliation";

const item = {
	description: "HOYOVERSE",
	installmentAmount: 43.11,
	installments: 12,
	purchaseDate: "2025-12-22",
	storeName: null,
	time: "16:18",
	totalAmount: 517.4,
};
const exact = { ...item, existingInstallments: 12, installmentAmount: 43.19, time: "16:18:00" };
const similar = { ...exact, description: "6480 Genesis Crystals", totalAmount: 518.28 };

test("elects the only exact candidate, whatever installment value it shows", () => {
	expect(findExactPurchaseMatch(item, [similar, exact])).toBe(exact);
});

test("elects nothing when no candidate or more than one is exact", () => {
	expect(findExactPurchaseMatch(item, [similar])).toBeUndefined();
	expect(findExactPurchaseMatch(item, [exact, { ...exact }])).toBeUndefined();
	for (const difference of [
		{ totalAmount: 517.41 },
		{ purchaseDate: "2025-12-23" },
		{ time: "16:19" },
		{ installments: 10 },
	])
		expect(findExactPurchaseMatch(item, [{ ...exact, ...difference }])).toBeUndefined();
});
