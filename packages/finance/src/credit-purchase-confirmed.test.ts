import { expect, test } from "bun:test";
import { confirmedPurchaseValue } from "./credit-purchase";

const purchase = {
	currency: "BRL",
	fees: [{ amount: 2.32, name: "IOF", type: "FIXED" as const }],
	installmentAmountsCents: [3366, 3366],
	originalAmount: 65,
	totalAmountCents: 6732,
};

test("a fully imported purchase keeps its card currency value when changed to a foreign currency", () => {
	expect(confirmedPurchaseValue(purchase, [1, 2], "BRL", "usd")).toEqual({ principal: 65, total: 67.32 });
});

test("the value is not confirmed in the card currency or with installments still unsynced", () => {
	expect(confirmedPurchaseValue(purchase, [1, 2], "BRL", "BRL")).toBeUndefined();
	expect(confirmedPurchaseValue(purchase, [1, 1], "BRL", "USD")).toBeUndefined();
});
