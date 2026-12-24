import { expect, test } from "bun:test";
import { cardEntryKind } from "./entry-rules";

test("classifies a card line the same way for every source", () => {
	for (const [description, amount, kind] of [
		["Loja", 0, "EMPTY"],
		["Pagamento recebido", -100, "PAYMENT"],
		["Resgate pontos", -30, "PAYMENT"],
		["Saldo anterior", 500, "BALANCE"],
		["Total da fatura", 500, "BALANCE"],
		["IOF compra internacional", 3.5, "CHARGE"],
		["Estorno LOJA", 40, "REFUND"],
		["Loja", -40, "REFUND"],
		["Loja", 40, "PURCHASE"],
	] as const)
		expect(cardEntryKind(description, amount)).toBe(kind);
});
