import { expect, test } from "bun:test";
import { createLoanContract, loanContractSummary } from "@zaimu/finance/loan-contract";
import type { Loan } from "@/lib/api";
import { loanPayoffAmount, loanRemainingInstallments, summarizeActiveLoans } from "./loan-summary";

const loanFixture = (overrides: Partial<Loan> = {}): Loan =>
	({
		amortization: "PRICE",
		currency: "BRL",
		dueDay: 10,
		firstDueDate: "2026-01-10",
		id: "loan",
		installmentAmount: 100,
		interestRate: 0.02,
		lender: "Banco",
		paidInstallments: 0,
		principalAmount: 1000,
		remainingInstallments: 12,
		remainingPrincipal: 900,
		remainingTotal: 1200,
		startDate: "2025-12-10",
		totalInstallments: 12,
		userId: "owner",
		...overrides,
	}) as Loan;

const contract = (discount: "PRESENT_VALUE" | "NO_DISCOUNT", dayCount?: "MONTHLY" | "ACTUAL_30") =>
	createLoanContract("contract", "bank", {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		dayCount,
		discount,
		firstDueDate: "2027-01-10",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 1200,
		rate: { fixedPeriod: "MONTHLY", fixedRate: 2 },
		startDate: "2026-12-10",
		totalInstallments: 12,
	});

test("counts the pending installments, using the total when the remainder is missing", () => {
	expect(loanRemainingInstallments(loanFixture())).toBe(12);
	expect(loanRemainingInstallments(loanFixture({ remainingInstallments: 7 }))).toBe(7);
	expect(
		loanRemainingInstallments(loanFixture({ remainingInstallments: undefined, totalInstallments: 24 })),
	).toBe(24);
});

test("pays off a contract by its discount convention, not the contracted principal", () => {
	const today = "2026-12-10";
	const discounted = contract("PRESENT_VALUE");
	const full = contract("NO_DISCOUNT");
	const discountedLoan = loanFixture({ contractBook: discounted, ...loanContractSummary(discounted) });
	const fullLoan = loanFixture({ contractBook: full, ...loanContractSummary(full) });

	// Monthly PRESENT_VALUE settles the outstanding balance; NO_DISCOUNT pays every remaining installment.
	expect(loanPayoffAmount(discountedLoan, today)).toBeCloseTo(
		loanContractSummary(discounted).remainingPrincipal,
		2,
	);
	expect(loanPayoffAmount(fullLoan, today)).toBeCloseTo(loanContractSummary(full).remainingTotal, 2);
	expect(loanPayoffAmount(fullLoan, today)).toBeGreaterThan(loanPayoffAmount(discountedLoan, today) + 100);
});

test("falls back to the unpaid principal when there is no contract or no reference rate", () => {
	const today = "2026-12-10";
	expect(loanPayoffAmount(loanFixture({ remainingPrincipal: 640 }), today)).toBe(640);
	expect(
		loanPayoffAmount(loanFixture({ principalAmount: 1000, remainingPrincipal: undefined }), today),
	).toBe(1000);
	const indexed = createLoanContract(
		"indexed",
		"bank",
		{
			amortization: "PRICE",
			charges: [],
			currency: "BRL",
			dayCount: "ACTUAL_30",
			discount: "PRESENT_VALUE",
			firstDueDate: "2027-01-10",
			graceInterest: "PAY",
			graceMonths: 0,
			lateFinePercent: 0,
			lateMonthlyPercent: 0,
			principalAmount: 1200,
			rate: { fixedPeriod: "MONTHLY", indicator: "CDI", percentage: 100 },
			startDate: "2026-12-10",
			totalInstallments: 12,
		},
		() => 0.01,
	);
	const indexedLoan = loanFixture({ contractBook: indexed, ...loanContractSummary(indexed) });
	const settlementDate = "2027-03-15";
	expect(loanPayoffAmount(indexedLoan, settlementDate)).toBe(
		loanContractSummary(indexed).remainingPrincipal,
	);
	expect(loanPayoffAmount(indexedLoan, settlementDate, () => 0.01)).toBeGreaterThan(
		loanContractSummary(indexed).remainingPrincipal,
	);
});

test("sums the active loans per currency", () => {
	const today = "2026-12-10";
	const summary = summarizeActiveLoans(
		[
			loanFixture({ id: "a", remainingInstallments: 5, remainingPrincipal: 300, remainingTotal: 500 }),
			loanFixture({
				id: "b",
				installmentAmount: 200,
				remainingInstallments: 3,
				remainingPrincipal: 500,
				remainingTotal: 600,
			}),
			loanFixture({
				currency: "USD",
				id: "c",
				installmentAmount: 50,
				remainingInstallments: 2,
				remainingPrincipal: 90,
				remainingTotal: 100,
			}),
		],
		today,
	);

	expect(summary.remainingInstallments).toBe(10);
	expect(summary.installmentAmount).toEqual([
		{ amount: 300, currency: "BRL" },
		{ amount: 50, currency: "USD" },
	]);
	expect(summary.remainingPrincipal).toEqual([
		{ amount: 800, currency: "BRL" },
		{ amount: 90, currency: "USD" },
	]);
	expect(summary.remainingTotal).toEqual([
		{ amount: 1100, currency: "BRL" },
		{ amount: 100, currency: "USD" },
	]);
});

test("uses the installment fallback for loans without a remaining total", () => {
	const summary = summarizeActiveLoans(
		[loanFixture({ remainingInstallments: 4, remainingTotal: undefined })],
		"2026-12-10",
	);
	expect(summary.remainingTotal).toEqual([{ amount: 400, currency: "BRL" }]);
});
