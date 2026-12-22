import { describe, expect, test } from "bun:test";
import { parsePocketTransfer, pocketKey } from "./pocket-transfer";

describe("parsePocketTransfer", () => {
	test("an outflow named 'Dinheiro reservado X' reserves into X", () => {
		expect(parsePocketTransfer("Dinheiro reservado Faturas", -3027.34)).toEqual({
			direction: "RESERVE",
			pocket: "Faturas",
		});
	});
	test("an inflow named 'Dinheiro retirado X' withdraws from X, keeping the whole multi-word name", () => {
		expect(parsePocketTransfer("  dinheiro   retirado Cofrinho Mercado Livre ", 2068.91)).toEqual({
			direction: "WITHDRAW",
			pocket: "Cofrinho Mercado Livre",
		});
	});
	test("the sign must agree with the direction", () => {
		expect(parsePocketTransfer("Dinheiro reservado Faturas", 10)).toBeNull();
		expect(parsePocketTransfer("Dinheiro retirado Faturas", -10)).toBeNull();
	});
	test("other descriptions and a missing pocket name never match", () => {
		expect(parsePocketTransfer("Dinheiro reservado", -10)).toBeNull();
		expect(parsePocketTransfer("Pix recebido", 10)).toBeNull();
		expect(parsePocketTransfer("Dinheiro retirado Faturas", 0)).toBeNull();
	});
	test("pocket keys ignore case, accents and spacing", () => {
		expect(pocketKey("  Poupança   Férias ")).toBe(pocketKey("poupanca ferias"));
	});
});
