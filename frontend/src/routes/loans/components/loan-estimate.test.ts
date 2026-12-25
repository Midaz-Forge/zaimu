import { expect, test } from "bun:test";
import { createLoanContract } from "@zaimu/finance/loan-contract";
import { loanEstimate, needsAccountDebit } from "./loan-estimate";

const book = createLoanContract("loan", "bank", {
	amortization: "PRICE",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2027-01-10",
	graceInterest: "PAY",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 1000,
	rate: { fixedPeriod: "MONTHLY", fixedRate: 2 },
	startDate: "2026-12-10",
	totalInstallments: 12,
});

test("says why there is no expected amount instead of hiding the line", () => {
	expect(loanEstimate(book, { count: 1, date: "2026-12-09", mode: "FRONT" })).toBe(
		"Sem valor previsto: Contrato indisponível nesta data",
	);
	expect(loanEstimate(book, { count: 1, date: "2026-12-10", mode: "FRONT" })).toStartWith(
		"Valor ajustado previsto:",
	);
	expect(loanEstimate(book, { count: 0, date: "2026-12-10", mode: "FRONT" })).toBeUndefined();
});

test("asks for the account debit only across currencies", () => {
	expect(needsAccountDebit("BRL", "BRL")).toBe(false);
	expect(needsAccountDebit(undefined, "BRL")).toBe(false);
	expect(needsAccountDebit("USD", "BRL")).toBe(true);
});
