import { describe, expect, test } from "bun:test";
import {
	alignLoanSchedule,
	bankDueDates,
	bankLoanSchedule,
	closeLoanContract,
	confirmReceiptDebit,
	impliedLoanRate,
	linkLoanSuccessor,
	settleBankPayment,
} from "./loan-bank";
import {
	createLoanContract,
	loanContractSummary,
	type LoanContractTerms,
	loanReceiptIsPartial,
	outstandingLoanSchedule,
} from "./loan-contract";

const terms: LoanContractTerms = {
	amortization: "PRICE",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2026-02-10",
	graceInterest: "PAY",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 1000,
	rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
	startDate: "2026-01-10",
	totalInstallments: 10,
};
const contract = (id = "loan", changes: Partial<LoanContractTerms> = {}) =>
	createLoanContract(id, "bank", { ...terms, ...changes });
const none = { accountAmount: null, accountCurrency: null, accountId: null, transactionId: null };

describe("bank loan schedule", () => {
	test("every installment is the bank's and the principal closes at zero", () => {
		const rows = bankLoanSchedule({
			amortization: "PRICE",
			currency: "BRL",
			dueDates: bankDueDates("2026-01-31", 96, 1),
			installment: 523.47,
			// The bank's own rate does not reproduce its installment: the first period had extra days.
			monthlyRate: 1.8,
			principal: 23_456.78,
		})!;
		expect(rows).toHaveLength(96);
		expect(new Set(rows.map(row => (row.principal + row.interest).toFixed(2)))).toEqual(
			new Set(["523.47"]),
		);
		expect(rows.reduce((sum, row) => sum + row.principal, 0)).toBeCloseTo(23_456.78, 2);
		expect(rows.at(-1)!.balance).toBe(0);
		expect(rows[1]!.dueDate).toBe("2026-02-28");
		expect(rows[2]!.dueDate).toBe("2026-03-31");
	});
	test("installments that do not repay the principal are refused, not disguised", () => {
		expect(impliedLoanRate(1000, 90, 10)).toBeNull();
		expect(impliedLoanRate(1000, 100, 10)).toBe(0);
	});
	test("SAC keeps the principal constant and interest over the balance", () => {
		const rows = bankLoanSchedule({
			amortization: "SAC",
			currency: "BRL",
			dueDates: bankDueDates("2026-01-10", 4, 1),
			installment: 260,
			monthlyRate: 1,
			principal: 1000,
		})!;
		expect(rows.map(row => [row.principal, row.interest])).toEqual([
			[250, 10],
			[250, 7.5],
			[250, 5],
			[250, 2.5],
		]);
	});
	test("irregular periods spread up to the last due date", () => {
		expect(bankDueDates("2026-01-01", 3, null, "2026-01-29")).toEqual([
			"2026-01-01",
			"2026-01-15",
			"2026-01-29",
		]);
	});
});

describe("bank loan payments", () => {
	test("settles what the bank says it settled: the difference is discount or late charge", () => {
		const discounted = settleBankPayment(contract(), {
			...none,
			amount: 95,
			date: "2026-02-10",
			id: "a",
			installments: 1,
		});
		expect(outstandingLoanSchedule(discounted)).toHaveLength(9);
		expect(discounted.receipts[0]).toMatchObject({ amount: 95, kind: "PAYMENT", lateCharges: 0 });
		expect(discounted.receipts[0]!.allocations[0]!.discount).toBe(5);
		const late = settleBankPayment(discounted, {
			...none,
			amount: 103,
			date: "2026-03-15",
			id: "b",
			installments: 1,
		});
		expect(outstandingLoanSchedule(late)).toHaveLength(8);
		expect(late.receipts[1]!.lateCharges).toBe(3);
		expect(loanContractSummary(late).totalPaid).toBe(198);
	});
	test("a bank that pays an installment in parts leaves the remainder due instead of a discount", () => {
		const partial = settleBankPayment(contract(), {
			...none,
			allowPartial: true,
			amount: 30,
			date: "2026-02-10",
			id: "a",
			installments: 1,
		});
		expect(partial.receipts[0]).toMatchObject({
			amount: 30,
			kind: "PAYMENT",
			lateCharges: 0,
		});
		expect(partial.receipts[0]!.allocations[0]).toMatchObject({
			discount: 0,
			interest: 0,
			principal: 30,
		});
		expect(outstandingLoanSchedule(partial)).toHaveLength(10);
		expect(outstandingLoanSchedule(partial)[0]!.principal).toBe(70);
		expect(loanReceiptIsPartial(partial, partial.receipts[0]!)).toBe(true);
		const completed = settleBankPayment(partial, {
			...none,
			allowPartial: true,
			amount: 75,
			date: "2026-02-15",
			id: "b",
			installments: 1,
		});
		expect(completed.receipts[1]).toMatchObject({
			amount: 75,
			kind: "PAYMENT",
			lateCharges: 5,
		});
		expect(completed.receipts[1]!.allocations[0]).toMatchObject({
			discount: 0,
			interest: 0,
			principal: 70,
		});
		expect(outstandingLoanSchedule(completed)).toHaveLength(9);
		expect(outstandingLoanSchedule(completed)[0]!.principal).toBe(100);
		expect(loanReceiptIsPartial(completed, completed.receipts[1]!)).toBe(false);
	});
	test("an amount that covers more installments than listed settles them", () => {
		const paid = settleBankPayment(contract(), {
			...none,
			amount: 1000,
			date: "2026-02-10",
			id: "a",
			installments: 1,
		});
		expect(outstandingLoanSchedule(paid)).toEqual([]);
		expect(paid.receipts[0]!.kind).toBe("PAYOFF");
	});
	test("an earlier payment may arrive after a later one", () => {
		const later = settleBankPayment(contract(), {
			...none,
			amount: 100,
			date: "2026-03-10",
			id: "b",
			installments: 1,
		});
		const both = settleBankPayment(later, {
			...none,
			amount: 100,
			date: "2026-02-10",
			id: "a",
			installments: 1,
		});
		expect(both.versions.map(version => version.effectiveDate)).toEqual([
			"2026-01-10",
			"2026-03-10",
			"2026-03-10",
		]);
		expect(both.receipts.map(row => row.date)).toEqual(["2026-03-10", "2026-02-10"]);
	});
	test("aligning replaces only what is due and keeps the contracted term", () => {
		const paid = settleBankPayment(contract(), {
			...none,
			amount: 100,
			date: "2026-02-10",
			id: "a",
			installments: 1,
		});
		const rows = bankLoanSchedule({
			amortization: "PRICE",
			currency: "BRL",
			dueDates: bankDueDates("2026-05-10", 7, 1),
			firstNumber: 4,
			installment: 100,
			monthlyRate: null,
			principal: 700,
		})!;
		const aligned = alignLoanSchedule(paid, rows, "2026-04-01");
		expect(loanContractSummary(aligned)).toMatchObject({
			paidInstallments: 3,
			remainingInstallments: 7,
			remainingPrincipal: 700,
			totalInstallments: 10,
			totalPaid: 100,
		});
	});
	test("a registered payment takes the amount the bank debited, without reopening installments", () => {
		const settle = (book: ReturnType<typeof contract>, id: string, amount: number) =>
			settleBankPayment(book, { ...none, amount, date: "2026-02-10", id, installments: 1 });
		// Another payment came after it: only the newest could be corrected by allocating it again.
		const book = settle(settle(contract(), "a", 100), "b", 100.19);
		const confirm = (id: string, amount: number, installment: number | null = 100.19) =>
			confirmReceiptDebit(book, id, { accountAmount: amount, amount, installment });
		const fixed = confirm("a", 100.19);
		expect(fixed.receipts[0]).toMatchObject({
			accountAmount: 100.19,
			allocations: [{ discount: 0, interest: 0.19, principal: 100 }],
			amount: 100.19,
			lateCharges: 0,
		});
		expect(outstandingLoanSchedule(fixed)).toEqual(outstandingLoanSchedule(book));
		expect(loanContractSummary(fixed).totalPaid).toBe(200.38);
		expect(
			confirmReceiptDebit(fixed, "a", { accountAmount: 100.19, amount: 100.19, installment: 100.19 }),
		).toBe(fixed);
		// The regular installment was never a fine; any other excess is one, and a shortfall is a discount.
		expect(confirm("b", 100.19).receipts[1]).toMatchObject({
			allocations: [{ interest: 0.19 }],
			lateCharges: 0,
		});
		expect(confirm("a", 101.5).receipts[0]).toMatchObject({ amount: 101.5, lateCharges: 1.5 });
		expect(confirm("a", 99).receipts[0]).toMatchObject({ allocations: [{ discount: 1 }], amount: 99 });
		expect(confirm("b", 100.19, 100)).toBe(book);
	});
	test("aligning to another installment updates the quoted one", () => {
		const quoted = contract("loan", { nominalInstallment: 100 });
		const { schedule } = quoted.versions[0]!;
		const installment = (...change: [number?]) =>
			alignLoanSchedule(quoted, schedule, "2026-04-01", ...change).versions.at(-1)!.terms
				.nominalInstallment;
		expect(installment(100.19)).toBe(100.19);
		expect(installment()).toBe(100);
	});
});

describe("closed and ported contracts", () => {
	test("closing clears the debt without counting a payment", () => {
		const closed = closeLoanContract(contract(), { date: "2026-04-01", id: "close" });
		expect(loanContractSummary(closed)).toMatchObject({ remainingInstallments: 0, totalPaid: 0 });
	});
	test("portability chains both contracts", () => {
		const { source, successor } = linkLoanSuccessor(
			contract("old"),
			contract("new", { firstDueDate: "2026-05-10", startDate: "2026-04-10" }),
			"ported",
		);
		expect(source.successorLoanId).toBe("new");
		expect(successor.predecessorLoanId).toBe("old");
		expect(outstandingLoanSchedule(source)).toEqual([]);
		expect(source.receipts[0]).toMatchObject({ amount: 1000, date: "2026-04-10", kind: "REFINANCE" });
		expect(() => linkLoanSuccessor(source, contract("third"), "again")).toThrow("já foi substituído");
	});
	test("a contract cannot replace a later one", () => {
		expect(() =>
			linkLoanSuccessor(
				contract("new", { firstDueDate: "2026-05-10", startDate: "2026-04-10" }),
				contract("old"),
				"x",
			),
		).toThrow("anterior");
	});
});
