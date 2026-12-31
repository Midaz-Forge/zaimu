import { expect, test } from "bun:test";
import { loanDebtName } from "./loan-debt-name";

test("a store credit debt has no loan prefix", () => {
	expect(loanDebtName({ description: "Rede de Duda", lender: "Shopee", storeName: "Shopee" })).toBe(
		"Rede de Duda",
	);
	expect(loanDebtName({ description: " ", lender: "Shopee", storeName: "Shopee" })).toBe("Shopee");
});

test("a loan without a store keeps the prefix", () => {
	expect(loanDebtName({ description: "Reforma", lender: "Bank", storeName: null })).toBe(
		"Empréstimo Reforma",
	);
	expect(loanDebtName({ description: null, lender: "Bank", storeName: " " })).toBe("Empréstimo Bank");
});
