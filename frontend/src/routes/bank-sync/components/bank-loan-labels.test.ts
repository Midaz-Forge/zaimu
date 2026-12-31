import { describe, expect, test } from "bun:test";
import { candidateLoans } from "./bank-loan-labels";

const rows = [
	{ id: "nubank", lender: "Nubank" },
	{ id: "mercado-pago", lender: "Mercado Pago" },
	{ id: "linked", lender: "Nubank" },
];

describe("candidate loans", () => {
	test("offers only the backend's candidates, most likely first", () => {
		expect(candidateLoans(["nubank"], rows).map(row => row.id)).toEqual(["nubank"]);
		expect(candidateLoans(["linked", "nubank"], rows, new Set(["linked"])).map(row => row.id)).toEqual([
			"nubank",
		]);
	});
	test("never offers an unrelated loan that happens to be registered", () => {
		const candidates = candidateLoans(["nubank"], rows);
		expect(candidates.some(row => row.lender === "Mercado Pago")).toBe(false);
		expect(candidateLoans([], rows)).toEqual([]);
	});
});
