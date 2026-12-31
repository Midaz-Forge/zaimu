import { expect, test } from "bun:test";
import { formatInstallments } from "./loan-format";

test("formats a single installment", () => {
	expect(formatInstallments([9])).toBe("Parcela 9");
});

test("formats several installments, collapsing consecutive runs", () => {
	expect(formatInstallments([1, 3])).toBe("Parcelas 1, 3");
	expect(formatInstallments([9, 10, 11, 13, 15, 16])).toBe("Parcelas 9 a 11, 13, 15 a 16");
});

test("leaves absent installments blank", () => {
	expect(formatInstallments([])).toBe("");
});
