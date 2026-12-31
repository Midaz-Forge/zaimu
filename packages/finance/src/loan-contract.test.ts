import { describe, expect, test } from "bun:test";
import { shiftMonths } from "./financial-indicators";
import { bankLoanSchedule } from "./loan-bank";
import {
	activeLoanVersion,
	applyLoanSimulation,
	assertLoanQuoteAccepted,
	bankLoanEditableTermsChanged,
	bankLoanLockedFieldChange,
	buildContractSchedule,
	contractedLoanTerms,
	correctLoanReceiptAmount,
	createLoanContract,
	editableLoanTerms,
	editLoanContractTerms,
	loanContractEditChanges,
	loanContractSummary,
	type LoanContractTerms,
	loanOperationFloor,
	loanReceiptHistory,
	loanReceiptInstallments,
	loanScheduleTotal,
	outstandingLoanSchedule,
	recordLoanPayment,
	remainingLoanTerms,
	removeLoanReceipt,
	reverseLoanReceipt,
	simulateLoanAnticipationByAmount,
	simulateLoanOperation,
	standingLoanReceipts,
} from "./loan-contract";
import { loanBookPaymentRows } from "./loan-legacy";
const terms = (overrides: Partial<LoanContractTerms> = {}): LoanContractTerms => ({
	amortization: "PRICE",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2026-02-01",
	graceInterest: "CAPITALIZE",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 10000,
	rate: { fixedPeriod: "MONTHLY", fixedRate: 1 },
	startDate: "2026-01-01",
	totalInstallments: 12,
	...overrides,
});
const payment = { accountAmount: 100, accountCurrency: "BRL", accountId: "account", id: "p1" };
const installmentAmount = (book: ReturnType<typeof createLoanContract>) => {
	const row = outstandingLoanSchedule(book)[0]!;
	return row.principal + row.interest + row.charges;
};
describe("versioned loan contract", () => {
	test.each(["PRICE", "SAC"] as const)("%s conserves principal and reaches zero", amortization => {
		const rows = buildContractSchedule(terms({ amortization, firstDueDate: "2026-01-31" }));
		expect(rows.reduce((sum, row) => sum + Math.round(row.principal * 100), 0)).toBe(1000000);
		expect(rows.at(-1)!.balance).toBe(0);
		expect(rows[1]!.dueDate).toBe("2026-02-28");
		expect(rows[2]!.dueDate).toBe("2026-03-31");
	});
	test("zero rate and capitalized grace", () => {
		const zero = buildContractSchedule(
			terms({ principalAmount: 100, rate: { fixedRate: 0 }, totalInstallments: 3 }),
		);
		expect(loanScheduleTotal(zero, terms())).toBe(100);
		const grace = buildContractSchedule(terms({ graceMonths: 2 }));
		expect(grace[0]!.principal).toBe(0);
		expect(grace[0]!.interest).toBe(0);
		expect(grace[1]!.balance).toBe(10201);
		expect(grace.at(-1)!.balance).toBe(0);
	});
	test("manual principal mismatch rejected", () => {
		expect(() =>
			buildContractSchedule(
				terms({
					amortization: "MANUAL",
					manualSchedule: [{ charges: 0, dueDate: "2026-02-01", interest: 5, principal: 90 }],
					totalInstallments: 1,
				}),
			),
		).toThrow();
	});
	test("installment payments preserve immutable versions and can be reversed", () => {
		const book = createLoanContract("loan", "bank", terms());
		const original = JSON.stringify(book);
		const first = activeLoanVersion(book).schedule[0]!;
		const amount = first.principal + first.interest + first.charges;
		const next = recordLoanPayment(book, {
			...payment,
			amount,
			date: "2026-02-01",
			expectedRevision: 1,
			time: "09:15",
		});
		expect(next.receipts[0]!.time).toBe("09:15");
		expect(JSON.stringify(book)).toBe(original);
		expect(next.receipts[0]!.allocations[0]!.interest).toBe(first.interest);
		expect(next.receipts[0]!.allocations[0]!.principal).toBe(first.principal);
		expect(loanScheduleTotal(outstandingLoanSchedule(next), terms())).toBeCloseTo(
			loanScheduleTotal(outstandingLoanSchedule(book), terms()) - amount,
		);
		const restored = reverseLoanReceipt(next, "p1", "r1", "2026-02-02", 2);
		expect(loanScheduleTotal(outstandingLoanSchedule(restored), terms())).toBe(
			loanScheduleTotal(outstandingLoanSchedule(book), terms()),
		);
	});
	test("payments must settle whole installments", () => {
		const book = createLoanContract("loan", "bank", terms());
		expect(() =>
			recordLoanPayment(book, {
				...payment,
				amount: 100,
				date: "2026-02-01",
				expectedRevision: 1,
			}),
		).toThrow("parcela inteira");
	});
	test("an amount paid becomes an anticipation of whole installments without changing the contract", () => {
		const book = createLoanContract(
			"loan",
			"bank",
			terms({
				firstDueDate: "2027-01-10",
				principalAmount: 34.9,
				rate: { fixedRate: 0 },
				totalInstallments: 1,
			}),
		);
		const simulation = simulateLoanAnticipationByAmount(book, {
			amount: 31.86,
			date: "2026-12-11",
		});
		expect(simulation).toMatchObject({
			amount: 31.86,
			discount: 3.04,
			input: { count: 1, mode: "PAYOFF", quotedAmount: 31.86 },
		});
		const next = applyLoanSimulation(book, simulation, payment);
		expect(next.receipts.at(-1)).toMatchObject({ amount: 31.86, kind: "PAYOFF" });
		expect(next.receipts.at(-1)!.allocations[0]!.discount).toBe(3.04);
		expect(outstandingLoanSchedule(next)).toEqual([]);
		expect(contractedLoanTerms(next)).toEqual(contractedLoanTerms(book));
		expect(activeLoanVersion(next).terms).toEqual(activeLoanVersion(book).terms);
		expect(loanContractSummary(next)).toMatchObject({
			paidInstallments: 1,
			remainingInstallments: 0,
			totalInstallments: 1,
			totalPaid: 31.86,
		});
	});
	test("an amount covers whole installments from the last pending ones by default", () => {
		const book = createLoanContract(
			"loan",
			"bank",
			terms({ principalAmount: 1000, rate: { fixedRate: 0 }, totalInstallments: 10 }),
		);
		const two = simulateLoanAnticipationByAmount(book, { amount: 150, date: "2026-01-10" });
		expect(two.input).toMatchObject({ count: 2, mode: "BACK", quotedAmount: 150 });
		expect(two.discount).toBe(50);
		const one = simulateLoanAnticipationByAmount(book, { amount: 50, date: "2026-01-10" });
		expect(one.input).toMatchObject({ count: 1, mode: "BACK", quotedAmount: 50 });
		expect(one.discount).toBe(50);
		expect(one.allocations[0]!.installmentId).toBe("1:10");
		expect(outstandingLoanSchedule(applyLoanSimulation(book, one, payment)).at(-1)?.number).toBe(9);
		const first = simulateLoanAnticipationByAmount(book, {
			amount: 100,
			date: "2026-01-10",
			mode: "FRONT",
		});
		expect(first.input).toMatchObject({ count: 1, mode: "FRONT", quotedAmount: 100 });
		expect(first.allocations[0]!.installmentId).toBe("1:1");
		expect(outstandingLoanSchedule(applyLoanSimulation(book, first, payment))[0]?.number).toBe(2);
		const payoff = simulateLoanAnticipationByAmount(book, { amount: 1000, date: "2026-01-10" });
		expect(payoff.input).toMatchObject({ mode: "PAYOFF", quotedAmount: 1000 });
		expect(outstandingLoanSchedule(applyLoanSimulation(book, payoff, payment))).toEqual([]);
		expect(() => simulateLoanAnticipationByAmount(book, { amount: 1000.01, date: "2026-01-10" })).toThrow(
			"excede saldo",
		);
	});
	test("selected anticipation discounts real debit and protects stale previews", () => {
		const book = createLoanContract("loan", "bank", terms());
		const simulation = simulateLoanOperation(book, { count: 2, date: "2026-01-10", mode: "BACK" });
		expect(simulation.discount).toBeGreaterThan(0);
		const next = applyLoanSimulation(book, simulation, payment);
		expect(outstandingLoanSchedule(next)).toHaveLength(10);
		expect(next.receipts[0]!.amount).toBe(simulation.amount);
		expect(() => applyLoanSimulation(next, simulation, { ...payment, id: "p2" })).toThrow();
		const timed = applyLoanSimulation(book, simulation, { ...payment, time: "09:15" });
		expect(timed.receipts[0]!.time).toBe("09:15");
	});
	test.each(["REDUCE_TERM", "REDUCE_PAYMENT"] as const)(
		"%s recalculates only outstanding principal",
		mode => {
			const book = createLoanContract("loan", "bank", terms());
			const simulation = simulateLoanOperation(book, { amount: 5000, date: "2026-01-15", mode });
			expect(simulation.schedule.reduce((sum, row) => sum + Math.round(row.principal * 100), 0)).toBe(
				500000,
			);
			expect(simulation.interestSaved).toBeGreaterThan(0);
			if (mode === "REDUCE_TERM") expect(simulation.schedule.length).toBeLessThan(12);
		},
	);
	test("missing reference blocks calculation rather than treating rate as zero", () => {
		expect(() =>
			createLoanContract("l", "b", terms({ rate: { indicator: "IPCA", percentage: 100 } })),
		).toThrow();
		const book = createLoanContract(
			"l",
			"b",
			terms({ rate: { indicator: "IPCA", percentage: 100 } }),
			() => -0.1,
		);
		expect(activeLoanVersion(book).schedule[0]!.interest).toBeLessThan(0);
	});
});

test("serialized quote key order does not invalidate an equivalent preview", () => {
	const book = createLoanContract("loan", "bank", terms());
	const quote = simulateLoanOperation(book, { count: 1, date: "2026-01-10", mode: "BACK" });
	const reorder = (value: unknown): unknown =>
		Array.isArray(value)
			? value.map(reorder)
			: value && typeof value === "object"
				? Object.fromEntries(
						Object.entries(value)
							.reverse()
							.map(([key, item]) => [key, reorder(item)]),
					)
				: value;
	const roundTrip = reorder(quote) as typeof quote;
	expect(applyLoanSimulation(book, roundTrip, payment).revision).toBe(2);
});

test("a late installment payment charges its fine and monthly charges in full", () => {
	const book = createLoanContract(
		"loan",
		"bank",
		terms({
			lateFinePercent: 2,
			lateMonthlyPercent: 3,
			principalAmount: 1000,
			rate: { fixedRate: 0 },
			totalInstallments: 1,
		}),
	);
	const date = shiftMonths(activeLoanVersion(book).schedule[0]!.dueDate, 1);
	const paid = recordLoanPayment(book, { ...payment, amount: 1048, date, expectedRevision: 1 });
	expect(paid.receipts.at(-1)!.lateCharges).toBe(48);
	expect(outstandingLoanSchedule(paid)).toEqual([]);
	expect(() => recordLoanPayment(book, { ...payment, amount: 1047, date, expectedRevision: 1 })).toThrow(
		"parcela inteira",
	);
});

test("sequential reversals restore earlier snapshots without losing audit receipts", () => {
	const original = createLoanContract("loan", "bank", terms());
	const first = recordLoanPayment(original, {
		...payment,
		amount: installmentAmount(original),
		date: "2026-02-01",
		expectedRevision: 1,
		id: "one",
	});
	const second = recordLoanPayment(first, {
		...payment,
		amount: installmentAmount(first),
		date: "2026-02-01",
		expectedRevision: 2,
		id: "two",
	});
	const reversedSecond = reverseLoanReceipt(second, "two", "reverse-two", "2026-02-01", 3);
	const reversedFirst = reverseLoanReceipt(reversedSecond, "one", "reverse-one", "2026-02-01", 4);
	expect(loanScheduleTotal(outstandingLoanSchedule(reversedFirst), terms())).toBe(
		loanScheduleTotal(outstandingLoanSchedule(original), terms()),
	);
	expect(reversedFirst.receipts).toHaveLength(4);
	expect(reversedFirst.receipts.reduce((sum, row) => sum + row.amount, 0)).toBe(0);
});

test("a deleted payment leaves the ledger and does not hold back the next payment's date", () => {
	const book = createLoanContract("loan", "bank", terms());
	const paid = recordLoanPayment(book, {
		...payment,
		amount: installmentAmount(book),
		date: "2026-02-20",
		expectedRevision: 1,
	});
	const next = removeLoanReceipt(paid, "p1", "gone", paid.revision);
	expect(standingLoanReceipts(next)).toEqual([]);
	expect(loanBookPaymentRows(next).filter(row => row.paidDate)).toEqual([]);
	expect(loanScheduleTotal(outstandingLoanSchedule(next), terms())).toBe(
		loanScheduleTotal(outstandingLoanSchedule(book), terms()),
	);
	const again = {
		...payment,
		amount: installmentAmount(next),
		date: "2026-02-10",
		expectedRevision: next.revision,
		id: "p2",
	};
	expect(standingLoanReceipts(recordLoanPayment(next, again))).toHaveLength(1);
});

test("only the newest payment can be deleted", () => {
	const pay = (from: ReturnType<typeof createLoanContract>, id: string) =>
		recordLoanPayment(from, {
			...payment,
			amount: installmentAmount(from),
			date: "2026-02-01",
			expectedRevision: from.revision,
			id,
		});
	const book = pay(pay(createLoanContract("loan", "bank", terms()), "one"), "two");
	expect(() => removeLoanReceipt(book, "one", "gone", book.revision)).toThrow("mais recentes");
	const first = removeLoanReceipt(book, "two", "gone", book.revision);
	expect(standingLoanReceipts(removeLoanReceipt(first, "one", "gone-too", first.revision))).toEqual([]);
});

test("summary counts settled installments and total paid", () => {
	const book = createLoanContract("loan", "bank", terms());
	const amount = installmentAmount(book);
	const paid = recordLoanPayment(book, {
		...payment,
		amount,
		date: "2026-02-01",
		expectedRevision: 1,
		id: "p1",
	});
	expect(loanContractSummary(paid)).toMatchObject({
		paidInstallments: 1,
		remainingInstallments: 11,
		totalPaid: amount,
	});
});

test("payoff includes configured arrears and audits their amount", () => {
	const book = createLoanContract(
		"loan",
		"bank",
		terms({
			lateFinePercent: 2,
			lateMonthlyPercent: 3,
			principalAmount: 1000,
			rate: { fixedRate: 0 },
			totalInstallments: 1,
		}),
	);
	const quote = simulateLoanOperation(book, { date: "2026-03-01", mode: "PAYOFF" });
	expect(quote.amount).toBe(1048);
	expect(quote.charges).toBe(48);
	const paid = applyLoanSimulation(book, quote, payment);
	expect(paid.receipts.at(-1)!.lateCharges).toBe(48);
});

test("principal amortization respects accrued interest and cannot bypass payoff charges", () => {
	const book = createLoanContract(
		"loan",
		"bank",
		terms({
			charges: [{ amount: 30, financed: false, name: "Tarifa", recurring: false }],
			principalAmount: 1000,
			totalInstallments: 3,
		}),
	);
	const partial = simulateLoanOperation(book, { amount: 500, date: "2026-02-01", mode: "REDUCE_PAYMENT" });
	expect(partial.amount).toBe(505);
	expect(partial.schedule[0]!.charges).toBe(30);
	const full = simulateLoanOperation(book, { amount: 1000, date: "2026-01-01", mode: "REDUCE_TERM" });
	expect(full.amount).toBe(simulateLoanOperation(book, { date: "2026-01-01", mode: "PAYOFF" }).amount);
});

test("first installment accounts for the real days between contract and first due date", () => {
	const rows = buildContractSchedule({
		amortization: "PRICE",
		charges: [{ amount: 16.03, financed: true, name: "IOF", recurring: false }],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-06",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 600,
		rate: { fixedRate: 3.75 },
		startDate: "2026-11-27",
		totalInstallments: 18,
	});
	const total = (row: (typeof rows)[number]) => row.principal + row.interest + row.charges;
	expect(total(rows[0]!)).toBeCloseTo(48.27, 1);
	expect(total(rows[1]!)).toBeCloseTo(48.27, 1);
	expect(rows.reduce((sum, row) => sum + total(row), 0)).toBeCloseTo(868.86, 0);
});

test("ACTUAL_30 with working due dates reproduces the Mercado Pago CCB", () => {
	const rows = buildContractSchedule({
		amortization: "PRICE",
		charges: [{ amount: 16.03, financed: true, name: "IOF", recurring: false }],
		currency: "BRL",
		dayCount: "ACTUAL_30",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-06",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 600,
		rate: { fixedRate: 3.75 },
		startDate: "2026-11-30",
		totalInstallments: 18,
		workingDueDate: true,
	});
	expect(rows.slice(0, 4).map(row => row.dueDate)).toEqual([
		"2027-01-06",
		"2027-02-08",
		"2027-03-08",
		"2027-04-06",
	]);
	expect(rows[17]!.dueDate).toBe("2028-06-06");
	expect(rows[0]!.principal).toBeCloseTo(19.66, 1);
	expect(rows[0]!.interest).toBeCloseTo(28.61, 1);
	for (const row of rows.slice(0, 17)) expect(row.principal + row.interest).toBeCloseTo(48.27, 1);
	expect(rows.at(-1)!.balance).toBe(0);
});

test("discounts an advance over 30-day months when the contract accrues by elapsed days", () => {
	const book = createLoanContract("loan", "bank", {
		amortization: "PRICE",
		charges: [{ amount: 16.03, financed: true, name: "IOF", recurring: false }],
		currency: "BRL",
		dayCount: "ACTUAL_30",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-06",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 600,
		rate: { fixedPeriod: "MONTHLY", fixedRate: 3.75 },
		startDate: "2026-11-30",
		totalInstallments: 18,
		workingDueDate: true,
	});
	const installments = book.versions[0]!.schedule.map(row =>
		Math.round((row.principal + row.interest) * 100),
	);
	expect(new Set(installments)).toEqual(new Set([4827]));
	const last = (count: number) =>
		simulateLoanOperation(book, { count, date: "2026-12-24", mode: "BACK" }).amount;
	expect([1, 2, 3, 4].map(last)).toEqual([25.19, 51.29, 78.44, 106.64]);
	// Figures quoted by the lender's app.
	const quotes = [1, 2, 3].map(count => {
		const { amount, discount } = simulateLoanOperation(book, {
			count,
			date: "2026-12-24",
			mode: "FRONT",
		});
		return [amount, discount];
	});
	expect(quotes).toEqual([
		[47.51, 0.76],
		[93.13, 3.41],
		[137.21, 7.6],
	]);
});

test("monthly contracts discount by due-date periods like the lender", () => {
	const count = 85;
	const dueDates = Array.from({ length: count }, (_, index) => shiftMonths("2026-05-10", index));
	const book = createLoanContract(
		"loan",
		"bank",
		terms({
			firstDueDate: "2026-05-10",
			principalAmount: 21171.9543,
			rate: { fixedPeriod: "MONTHLY", fixedRate: 1.4 },
			startDate: "2026-04-06",
			totalInstallments: count,
		}),
	);
	// Eight installments already paid; the remaining ones and the balance match the lender's app.
	book.versions[0]!.schedule = bankLoanSchedule({
		amortization: "PRICE",
		currency: "BRL",
		dueDates: dueDates.slice(8),
		firstNumber: 9,
		installment: 428.67,
		monthlyRate: 1.4,
		principal: 20312.31,
	})!;
	const last = (n: number) =>
		simulateLoanOperation(book, { count: n, date: "2026-12-31", mode: "BACK" }).amount;
	expect([1, 2, 3, 4, 5].map(last)).toEqual([148.35, 298.78, 451.31, 605.98, 762.81]);
	// Settling everything pays the outstanding balance the lender quotes.
	expect(simulateLoanOperation(book, { date: "2026-12-31", mode: "PAYOFF" }).amount).toBe(20312.31);
	// Choosing every installment from either side is the same payoff.
	for (const mode of ["FRONT", "BACK"] as const) {
		const all = simulateLoanOperation(book, { count: 77, date: "2026-12-31", mode });
		expect(all).toMatchObject({ amount: 20312.31, input: { mode: "PAYOFF" } });
	}
});

test("the lender's unrounded installment and total rounding reproduce its long quotes", () => {
	const count = 85;
	const dueDates = Array.from({ length: count }, (_, index) => shiftMonths("2026-05-10", index));
	const book = createLoanContract(
		"loan",
		"bank",
		terms({
			firstDueDate: "2026-05-10",
			nominalInstallment: 428.6657,
			principalAmount: 21171.9543,
			quoteRounding: "TOTAL",
			rate: { fixedPeriod: "MONTHLY", fixedRate: 1.4 },
			startDate: "2026-04-06",
			totalInstallments: count,
		}),
	);
	book.versions[0]!.schedule = bankLoanSchedule({
		amortization: "PRICE",
		currency: "BRL",
		dueDates: dueDates.slice(8),
		firstNumber: 9,
		installment: 428.67,
		monthlyRate: 1.4,
		principal: 20312.31,
	})!;
	const last = (n: number) =>
		simulateLoanOperation(book, { count: n, date: "2026-12-31", mode: "BACK" }).amount;
	// Figures quoted by the lender's app; only the total is rounded.
	const quotes: Record<number, number> = {
		1: 148.35,
		2: 298.78,
		3: 451.31,
		4: 605.98,
		5: 762.81,
		6: 921.84,
		7: 1083.09,
		8: 1246.61,
		9: 1412.41,
		10: 1580.53,
		11: 1751.01,
		12: 1923.87,
		13: 2099.16,
		14: 2276.9,
		15: 2457.12,
		16: 2639.87,
		17: 2825.18,
		18: 3013.08,
		19: 3203.61,
		20: 3396.81,
		21: 3592.72,
		22: 3791.37,
		23: 3992.79,
		24: 4197.04,
		25: 4404.15,
		72: 18236.69,
		73: 18640.35,
		75: 19464.71,
		76: 19885.56,
		77: 20312.31,
	};
	expect(Object.fromEntries(Object.keys(quotes).map(n => [n, last(Number(n))]))).toEqual(quotes);
	// What is still due is 77 unrounded installments, not 77 times the 428.67 debited (33007.59).
	expect(loanContractSummary(book)).toMatchObject({ installmentAmount: 428.67, remainingTotal: 33007.26 });
	expect(simulateLoanOperation(book, { count: 1, date: "2026-12-31", mode: "BACK" })).toMatchObject({
		afterTotal: 32578.59,
		beforeTotal: 33007.26,
	});
	expect(simulateLoanOperation(book, { date: "2026-12-31", mode: "PAYOFF" }).amount).toBe(20312.31);
});

describe("a payoff registered with the wrong amount", () => {
	const loan = () =>
		createLoanContract(
			"loan",
			"bank",
			terms({
				charges: [{ amount: 16.03, financed: true, name: "IOF", recurring: false }],
				dayCount: "ACTUAL_30",
				firstDueDate: "2027-01-06",
				principalAmount: 600,
				rate: { fixedPeriod: "MONTHLY", fixedRate: 3.75 },
				startDate: "2026-11-30",
				totalInstallments: 18,
				workingDueDate: true,
			}),
		);
	const quote = (quotedAmount: number, overrides = {}) =>
		simulateLoanOperation(loan(), { date: "2026-12-25", mode: "PAYOFF", quotedAmount, ...overrides });
	test("needs an explicit confirmation, unlike the lender's real quote", () => {
		const typo = quote(135.17);
		expect(typo.quoteShortfall).toBeCloseTo(500, -1);
		expect(() => assertLoanQuoteAccepted(typo)).toThrow("muito abaixo");
		expect(() => assertLoanQuoteAccepted(typo, true)).not.toThrow();
		expect(quote(635.17).quoteShortfall).toBeUndefined();
		// The last installments are legitimately worth much less than their face value.
		expect(quote(25.19, { count: 1, mode: "BACK" }).quoteShortfall).toBeUndefined();
	});
	test("is corrected in place, keeping what was contracted", () => {
		const book = loan();
		const paid = applyLoanSimulation(book, quote(135.17), payment);
		const fixed = correctLoanReceiptAmount(paid, "p1", { accountAmount: 635.17, amount: 635.17 });
		const right = applyLoanSimulation(book, quote(635.17), { ...payment, accountAmount: 635.17 });
		expect(fixed.receipts).toEqual(right.receipts);
		expect(loanContractSummary(fixed)).toMatchObject({
			paidInstallments: 18,
			remainingInstallments: 0,
			totalInstallments: 18,
			totalPaid: 635.17,
		});
		expect(contractedLoanTerms(fixed)).toEqual(contractedLoanTerms(book));
	});
});

test("correcting a regular payment allocates it again, only while it is the last operation", () => {
	const book = createLoanContract("loan", "bank", terms());
	const input = { ...payment, date: "2026-02-01", expectedRevision: 1 };
	const paidAmount = installmentAmount(book);
	const paid = recordLoanPayment(book, { ...input, amount: paidAmount });
	const fixedAmount = paidAmount + installmentAmount(paid);
	const fixed = correctLoanReceiptAmount(paid, "p1", { accountAmount: fixedAmount, amount: fixedAmount });
	const right = recordLoanPayment(book, { ...input, accountAmount: fixedAmount, amount: fixedAmount });
	expect(fixed.receipts).toEqual(right.receipts);
	expect(loanScheduleTotal(outstandingLoanSchedule(fixed), terms())).toBe(
		loanScheduleTotal(outstandingLoanSchedule(right), terms()),
	);
	expect(fixed.revision).toBe(paid.revision + 1);
	const reversed = reverseLoanReceipt(fixed, "p1", "r1", "2026-02-02", fixed.revision);
	expect(loanScheduleTotal(outstandingLoanSchedule(reversed), terms())).toBe(
		loanScheduleTotal(outstandingLoanSchedule(book), terms()),
	);
	const later = recordLoanPayment(paid, {
		...input,
		amount: installmentAmount(paid),
		expectedRevision: paid.revision,
		id: "p2",
	});
	expect(() =>
		correctLoanReceiptAmount(later, "p1", { accountAmount: fixedAmount, amount: fixedAmount }),
	).toThrow("mudou depois");
});

test("editing the terms after a payment keeps the contracted principal and the installments already paid", () => {
	const book = createLoanContract("loan", "bank", terms());
	const [first] = activeLoanVersion(book).schedule;
	const paid = recordLoanPayment(book, {
		...payment,
		amount: first!.principal + first!.interest,
		date: "2026-02-01",
		expectedRevision: 1,
	});
	const rows = outstandingLoanSchedule(paid);
	const edited = terms({
		firstDueDate: rows[0]!.dueDate,
		principalAmount: rows.reduce((sum, row) => sum + row.principal, 0),
		totalInstallments: rows.length,
	});
	paid.revision++;
	paid.versions.push({
		effectiveDate: "2026-02-01",
		reason: "EDIT",
		revision: paid.revision,
		schedule: buildContractSchedule(edited, paid.revision),
		terms: edited,
	});
	expect(contractedLoanTerms(paid).principalAmount).toBe(10000);
	expect(loanContractSummary(paid)).toMatchObject({
		paidInstallments: 1,
		remainingInstallments: 11,
		totalInstallments: 12,
	});
});

describe("loan operation floor", () => {
	const duplicatedBook = () => {
		const book = createLoanContract("loan", null, terms());
		book.revision = 2;
		const previous = book.versions[0]!;
		book.versions.push({
			...structuredClone(previous),
			effectiveDate: "2026-01-20",
			reason: "EDIT",
			revision: 2,
			schedule: previous.schedule.map(row => ({ ...row, id: `2:${row.number}` })),
		});
		return book;
	};

	test("ignores a trailing edit that repeated the conditions and schedule", () => {
		const book = duplicatedBook();
		expect(loanOperationFloor(book)).toEqual({ date: "2026-01-01", reason: "CREATE" });
		const paid = recordLoanPayment(book, {
			...payment,
			amount: installmentAmount(book),
			date: "2026-01-10",
			expectedRevision: 2,
		});
		expect(paid.receipts).toHaveLength(1);
		expect(
			simulateLoanOperation(book, { date: "2026-01-10", mode: "PAYOFF" }).allocations.length,
		).toBeGreaterThan(0);
	});

	test("receipt history lists newest first with the installments each payment settled", () => {
		const start = createLoanContract("loan", "bank", terms());
		const [first, second] = outstandingLoanSchedule(start);
		const initial = recordLoanPayment(start, {
			...payment,
			amount: first!.principal + first!.interest + first!.charges,
			date: "2026-01-10",
			expectedRevision: start.revision,
		});
		const paid = recordLoanPayment(initial, {
			...payment,
			amount: second!.principal + second!.interest + second!.charges,
			date: "2026-01-20",
			expectedRevision: initial.revision,
			id: "p2",
		});
		const history = loanReceiptHistory(paid);
		expect(history.map(row => row.id)).toEqual(["p2", "p1"]);
		expect(loanReceiptInstallments(paid, history[0]!)).toEqual([2]);
		expect(loanReceiptInstallments(paid, history[1]!)).toEqual([1]);
	});

	test("keeps the date of a real alteration and refuses earlier payments", () => {
		const book = duplicatedBook();
		book.versions[1]!.terms = { ...book.versions[1]!.terms, principalAmount: 9000 };
		expect(loanOperationFloor(book)).toEqual({ date: "2026-01-20", reason: "EDIT" });
		expect(() =>
			recordLoanPayment(book, {
				...payment,
				amount: installmentAmount(book),
				date: "2026-01-10",
				expectedRevision: 2,
			}),
		).toThrow("Contrato indisponível nesta data");
	});
});

describe("in-place contract edits", () => {
	test("replaces the conditions without recording another version", () => {
		const book = createLoanContract("loan", "bank", terms());
		const changed = terms({ principalAmount: 12000, rate: { fixedPeriod: "MONTHLY", fixedRate: 2 } });
		expect(loanContractEditChanges(book, changed)).toBe(true);
		const edited = editLoanContractTerms(book, changed, "2026-01-05");
		expect(edited.versions).toHaveLength(1);
		expect(edited.revision).toBe(book.revision + 1);
		expect(activeLoanVersion(edited).terms).toEqual(changed);
		expect(contractedLoanTerms(edited)).toEqual(changed);
		expect(loanContractSummary(edited)).toMatchObject({
			remainingInstallments: 12,
			totalInstallments: 12,
		});
		expect(loanOperationFloor(edited)).toEqual({ date: "2026-01-05", reason: "EDIT" });
	});

	test("adjusts only what is due after payments and blocks deleting the last payment", () => {
		const book = createLoanContract("loan", "bank", terms());
		const paid = recordLoanPayment(book, {
			...payment,
			amount: installmentAmount(book),
			date: "2026-02-01",
			expectedRevision: 1,
		});
		const rows = outstandingLoanSchedule(paid);
		const remaining = terms({
			firstDueDate: rows[0]!.dueDate,
			principalAmount: rows.reduce((sum, row) => sum + row.principal, 0),
			rate: { fixedPeriod: "MONTHLY", fixedRate: 2 },
			startDate: shiftMonths(rows[0]!.dueDate, -1),
			totalInstallments: rows.length,
		});
		expect(loanContractEditChanges(paid, remaining)).toBe(true);
		const unchanged = terms({
			firstDueDate: rows[0]!.dueDate,
			principalAmount: rows.reduce((sum, row) => sum + row.principal, 0),
			startDate: shiftMonths(rows[0]!.dueDate, -1),
			totalInstallments: rows.length,
		});
		expect(loanContractEditChanges(paid, unchanged)).toBe(false);
		const edited = editLoanContractTerms(paid, remaining, "2026-02-02");
		expect(edited.versions).toHaveLength(paid.versions.length);
		expect(activeLoanVersion(edited).schedule.map(row => row.dueDate)).toEqual(
			rows.map(row => row.dueDate),
		);
		expect(contractedLoanTerms(edited).principalAmount).toBe(10000);
		expect(contractedLoanTerms(edited).rate.fixedRate).toBe(2);
		expect(loanContractSummary(edited)).toMatchObject({
			paidInstallments: 1,
			remainingInstallments: 11,
			totalInstallments: 12,
		});
		expect(() => removeLoanReceipt(edited, "p1", "undo", edited.revision)).toThrow(
			"O contrato mudou depois deste pagamento",
		);
	});

	test("financed charges subtract from the principal and stay stable after payments", () => {
		const charged = terms({
			charges: [{ amount: 100, financed: true, name: "IOF", recurring: false }],
			principalAmount: 1000,
		});
		const book = createLoanContract("loan", "bank", charged);
		const paid = recordLoanPayment(book, {
			...payment,
			amount: installmentAmount(book),
			date: "2026-02-01",
			expectedRevision: 1,
		});
		const rows = outstandingLoanSchedule(paid);
		const openPrincipal = rows.reduce((sum, row) => sum + row.principal, 0);
		const edited = terms({
			charges: charged.charges,
			firstDueDate: rows[0]!.dueDate,
			principalAmount: openPrincipal - 100,
			startDate: shiftMonths(rows[0]!.dueDate, -1),
			totalInstallments: rows.length,
		});
		expect(loanContractEditChanges(paid, edited)).toBe(false);
		expect(loanContractEditChanges(paid, { ...edited, principalAmount: openPrincipal })).toBe(true);
	});
});

describe("bank-synced contract conditions", () => {
	const book = createLoanContract("loan", "bank", terms());

	test("locks the conditions the bank confirmed", () => {
		expect(bankLoanLockedFieldChange(book, terms())).toBeNull();
		expect(bankLoanLockedFieldChange(book, terms({ principalAmount: 9000 }))).toBe("principal");
		expect(bankLoanLockedFieldChange(book, terms({ totalInstallments: 11 }))).toBe("número de parcelas");
		expect(bankLoanLockedFieldChange(book, terms({ amortization: "SAC" }))).toBe("amortização");
		expect(bankLoanLockedFieldChange(book, terms({ currency: "USD" }))).toBe("moeda");
		expect(bankLoanLockedFieldChange(book, terms({ firstDueDate: "2026-03-01" }))).toBe(
			"primeiro vencimento",
		);
		expect(bankLoanLockedFieldChange(book, terms({ startDate: "2025-12-01" }))).toBe("início");
		expect(
			bankLoanLockedFieldChange(book, terms({ rate: { fixedPeriod: "MONTHLY", fixedRate: 2 } })),
		).toBe("juros e correção");
	});

	test("embedded financed charges subtract from the locked principal without changing the total", () => {
		const adjusted = terms({
			charges: [{ amount: 120, financed: true, name: "IOF", recurring: false }],
			principalAmount: 9880,
		});
		expect(bankLoanLockedFieldChange(book, adjusted)).toBeNull();
		expect(bankLoanEditableTermsChanged(book, adjusted)).toBe(true);
		expect(bankLoanEditableTermsChanged(book, terms({ lateFinePercent: 2 }))).toBe(true);
		expect(bankLoanLockedFieldChange(book, terms({ lateFinePercent: 2 }))).toBeNull();
		expect(bankLoanEditableTermsChanged(book, terms())).toBe(false);
	});
});

describe("editing the contract as signed", () => {
	const payFirst = (book: ReturnType<typeof createLoanContract>, count = 1) => {
		let paid = book;
		for (let index = 0; index < count; index++)
			paid = recordLoanPayment(paid, {
				...payment,
				amount: installmentAmount(paid),
				date: outstandingLoanSchedule(paid)[0]!.dueDate,
				expectedRevision: paid.revision,
				id: `p${index}`,
			});
		return paid;
	};

	test("shows the original conditions while the remainder comes from the payments", () => {
		const paid = payFirst(createLoanContract("loan", "bank", terms()), 3);
		const shown = editableLoanTerms(paid);
		expect(shown).toEqual(terms());
		const remaining = remainingLoanTerms(paid, shown);
		expect(remaining).toMatchObject({ firstDueDate: "2026-05-01", totalInstallments: 9 });
		expect(bankLoanLockedFieldChange(paid, remaining)).toBeNull();
		expect(loanContractEditChanges(paid, remaining)).toBe(false);
	});

	test("counts installments advanced from the end as settled", () => {
		const book = createLoanContract("loan", "bank", terms());
		const input = { count: 2, date: "2026-01-10", mode: "BACK" as const };
		const paid = applyLoanSimulation(book, simulateLoanOperation(book, input), payment);
		expect(editableLoanTerms(paid).totalInstallments).toBe(12);
		expect(remainingLoanTerms(paid, editableLoanTerms(paid))).toMatchObject({
			firstDueDate: "2026-02-01",
			totalInstallments: 10,
		});
	});

	test("an edited total, due day and financed charge show again after saving and later payments", () => {
		const paid = payFirst(createLoanContract("loan", "bank", terms()), 3);
		const wanted = {
			...editableLoanTerms(paid),
			charges: [{ amount: 100, financed: true, name: "IOF", recurring: false }],
			firstDueDate: "2026-02-10",
			principalAmount: 9900,
			totalInstallments: 15,
		};
		const edited = editLoanContractTerms(paid, remainingLoanTerms(paid, wanted), "2026-04-02");
		expect(outstandingLoanSchedule(edited)).toHaveLength(12);
		expect(outstandingLoanSchedule(edited)[0]!.dueDate).toBe("2026-05-10");
		expect(editableLoanTerms(edited)).toEqual(wanted);
		const later = recordLoanPayment(edited, {
			...payment,
			amount: installmentAmount(edited),
			date: "2026-05-10",
			expectedRevision: edited.revision,
			id: "later",
		});
		expect(editableLoanTerms(later)).toEqual(wanted);
	});

	test("refuses fewer installments than were already paid", () => {
		const paid = payFirst(createLoanContract("loan", "bank", terms()), 3);
		expect(() => remainingLoanTerms(paid, { ...editableLoanTerms(paid), totalInstallments: 3 })).toThrow(
			"já pagas",
		);
	});

	test("a contract without payments is edited as it is, keeping its grace period", () => {
		const book = createLoanContract("loan", "bank", terms({ graceMonths: 2 }));
		expect(editableLoanTerms(book)).toEqual(terms({ graceMonths: 2 }));
		const changed = terms({ graceMonths: 2, principalAmount: 9000 });
		expect(remainingLoanTerms(book, changed)).toEqual(changed);
	});

	test("a manual schedule keeps its settled rows on screen and saves only the open ones", () => {
		const manualSchedule = ["2026-02-01", "2026-03-01", "2026-04-01"].map(dueDate => ({
			charges: 0,
			dueDate,
			interest: 10,
			principal: 100,
		}));
		const manual = terms({
			amortization: "MANUAL",
			manualSchedule,
			principalAmount: 300,
			totalInstallments: 3,
		});
		const paid = payFirst(createLoanContract("loan", "bank", manual));
		expect(editableLoanTerms(paid)).toEqual(manual);
		const remaining = remainingLoanTerms(paid, editableLoanTerms(paid));
		expect(remaining.manualSchedule).toEqual(manualSchedule.slice(1));
		expect(bankLoanLockedFieldChange(paid, remaining)).toBeNull();
		expect(loanContractEditChanges(paid, remaining)).toBe(false);
	});
});
