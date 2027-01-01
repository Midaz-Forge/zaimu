import { describe, expect, test } from "bun:test";
import type { LoanReceipt } from "@zaimu/finance/loan-contract";
import {
	bankLoanContract,
	contractedInstallment,
	divergentSchedule,
	hasPartialPayments,
	installmentValue,
	isAbandoned,
	matchLocalLoans,
	matchReceipts,
	suggestSuccessor,
} from "./loan-reconciliation";
import type { RemoteLoan } from "./remote";

const loan = (changes: Partial<RemoteLoan> = {}): RemoteLoan => ({
	amortization: "PRICE",
	contractNumber: "1",
	currency: "BRL",
	firstDueDate: "2026-02-10",
	id: "id",
	identity: "one",
	installmentAmount: 110,
	kind: "LOAN",
	lastDueDate: "2026-11-10",
	monthlyRate: 1.77,
	name: "Empréstimo",
	outstandingBalance: 1000,
	paidInstallments: 0,
	payments: [],
	payroll: false,
	periodMonths: 1,
	principal: 1000,
	settledOn: null,
	startDate: "2026-01-10",
	totalInstallments: 10,
	...changes,
});
const receipt = (id: string, date: string, amount = 100) => ({ amount, date, id }) as LoanReceipt;
const payment = (id: string, date: string, amount = 100) => ({ amount, date, id, installments: 1 });

describe("contract from the bank", () => {
	test("installments follow the bank's face value and agree with it afterwards", () => {
		const contract = bankLoanContract(loan())!;
		expect(contract.terms).toMatchObject({ amortization: "PRICE", totalInstallments: 10 });
		expect(contract.schedule.every(row => Math.abs(row.principal + row.interest - 110) < 0.001)).toBe(
			true,
		);
		expect(divergentSchedule(loan(), contract.schedule)).toBeNull();
	});
	test("a term that does not end where the bank says is not monthly", () => {
		const contract = bankLoanContract(loan({ lastDueDate: "2026-04-14" }))!;
		expect(contract.terms.amortization).toBe("MANUAL");
		expect(contract.schedule.at(-1)!.dueDate).toBe("2026-04-14");
	});
	test("missing dates leave the contract to the user", () => {
		expect(bankLoanContract(loan({ firstDueDate: null }))).toBeNull();
		expect(bankLoanContract(loan({ installmentAmount: null, monthlyRate: null }))).toBeNull();
	});
	test("a closed contract uses the payments themselves as installments", () => {
		const contract = bankLoanContract(
			loan({
				lastDueDate: "2026-04-10",
				payments: [
					payment("a", "2026-02-10", 400),
					payment("b", "2026-03-10", 350),
					payment("c", "2026-04-10", 300),
				],
				settledOn: "2026-04-10",
				totalInstallments: 3,
			}),
		)!;
		expect(contract.schedule.map(row => Number((row.principal + row.interest).toFixed(2)))).toEqual([
			400, 350, 300,
		]);
		expect(contract.schedule.reduce((sum, row) => sum + row.principal, 0)).toBeCloseTo(1000, 2);
	});
	test("the bank's count, balance and installment win over the local schedule", () => {
		const { schedule } = bankLoanContract(loan())!;
		const rows = divergentSchedule(loan({ outstandingBalance: 700, paidInstallments: 3 }), schedule)!;
		expect(rows).toHaveLength(7);
		expect(rows[0]).toMatchObject({ dueDate: "2026-05-10", number: 4 });
		expect(rows.reduce((sum, row) => sum + row.principal, 0)).toBeCloseTo(700, 2);
	});
	test("a zeroed balance without settlement never rewrites a contract", () => {
		const abandoned = loan({ outstandingBalance: 0, paidInstallments: 3 });
		expect(isAbandoned(abandoned)).toBe(true);
		expect(divergentSchedule(abandoned, [])).toBeNull();
		expect(
			isAbandoned(loan({ outstandingBalance: 0, paidInstallments: 10, settledOn: "2026-11-10" })),
		).toBe(false);
	});
	test("a partially paid installment is not replaced by a fresh schedule", () => {
		const { schedule } = bankLoanContract(loan())!;
		const partial = schedule.map((row, index) =>
			index === 0 ? { ...row, interest: 0, principal: 80 } : row,
		);
		expect(divergentSchedule(loan({ outstandingBalance: 980, paidInstallments: 0 }), partial)).toBeNull();
	});
	describe("a quote below the contract's installment", () => {
		// Signed 10 days before the month of the first installment: 10,000 at 1.35% gives 198.14, not the 197.88 quoted.
		const signed = (debits: number[], changes: Partial<RemoteLoan> = {}) =>
			loan({
				firstDueDate: "2026-03-01",
				installmentAmount: 197.88,
				lastDueDate: "2033-04-01",
				monthlyRate: 1.35,
				outstandingBalance: 9850,
				paidInstallments: debits.length,
				payments: debits.map((amount, index) =>
					payment(`p${index}`, `2026-0${index + 3}-01`, amount),
				),
				principal: 10_000,
				startDate: "2026-01-22",
				totalInstallments: 86,
				...changes,
			});
		test("is replaced by the debit the contract confirms", () => {
			expect(contractedInstallment(signed([]))).toBe(198.14);
			expect(installmentValue(signed([198.14]))).toBe(198.14);
		});
		test("stands when the contract does not explain the debit, however often it repeats", () => {
			expect(installmentValue(signed([]))).toBe(197.88);
			expect(installmentValue(signed([198.5, 198.5, 198.5]))).toBe(197.88);
			expect(installmentValue(signed([198.14], { monthlyRate: null }))).toBe(197.88);
			expect(installmentValue(signed([198.14], { startDate: "2026-01-29" }))).toBe(197.88);
		});
		test("stands when it is far from the contract, as after a renegotiated installment", () => {
			expect(installmentValue(signed([198.14], { installmentAmount: 150 }))).toBe(150);
		});
		test("realigns a schedule built from it once", () => {
			const remote = signed([198.14, 198.14]);
			const { schedule } = bankLoanContract(signed([]))!;
			const rows = divergentSchedule(remote, schedule.slice(2))!;
			expect(rows).toHaveLength(84);
			expect(rows.every(row => Math.abs(row.principal + row.interest - 198.14) < 0.001)).toBe(true);
			expect(divergentSchedule(remote, rows)).toBeNull();
		});
	});
	test("more releases than settled installments mean partial payments", () => {
		expect(
			hasPartialPayments(
				loan({ paidInstallments: 8, payments: Array(9).fill(payment("p", "2026-02-10")) }),
			),
		).toBe(true);
		expect(
			hasPartialPayments(
				loan({ paidInstallments: 8, payments: Array(8).fill(payment("p", "2026-02-10")) }),
			),
		).toBe(false);
		expect(
			hasPartialPayments(loan({ paidInstallments: null, payments: [payment("p", "2026-02-10")] })),
		).toBe(false);
	});
});

describe("matching", () => {
	const local = {
		currency: "BRL",
		id: "local",
		institutionId: "bank",
		lender: "Banco",
		principal: 1000,
		startDate: "2026-01-12",
		totalInstallments: 10,
	};
	const lender = { institutionId: "bank", name: "Outro nome" };
	test("only the same terms are the same contract", () => {
		expect(matchLocalLoans(loan(), lender, [local]).exact).toHaveLength(1);
		expect(matchLocalLoans(loan(), lender, [{ ...local, totalInstallments: 12 }])).toMatchObject({
			exact: [],
			similar: [{ id: "local" }],
		});
		expect(
			matchLocalLoans(loan(), lender, [
				{ ...local, institutionId: "other" },
				{ ...local, principal: 2000 },
			]),
		).toEqual({ exact: [], similar: [] });
	});
	test("legacy lenders match by name, ignoring case and accents", () => {
		const legacy = { ...local, institutionId: null, lender: "BANCO PÃN" };
		expect(
			matchLocalLoans(loan(), { institutionId: "x", name: "Banco Pan" }, [legacy]).exact,
		).toHaveLength(1);
	});
	test("the registered institution name also identifies a legacy lender", () => {
		const legacy = { ...local, institutionId: null, lender: "Nubank" };
		expect(
			matchLocalLoans(
				loan(),
				{ institutionId: "bank", institutionName: "Nubank", name: "Nu Pagamentos S.A." },
				[legacy],
			).exact,
		).toHaveLength(1);
	});
	test("never offers a loan from another lender or with an unrelated value", () => {
		const nubank = {
			...local,
			id: "nubank",
			institutionId: "nubank",
			lender: "Nubank",
			principal: 21171.95,
			startDate: "2026-04-06",
			totalInstallments: 85,
		};
		const mercadoPago = {
			...local,
			id: "mercado-pago",
			institutionId: "mercado-pago",
			lender: "Mercado Pago",
			principal: 600,
			startDate: "2026-11-30",
			totalInstallments: 1,
		};
		const contract = loan({
			principal: 21171.95,
			startDate: "2026-04-06",
			totalInstallments: 85,
		});
		expect(
			matchLocalLoans(contract, { institutionId: "nubank", name: "Nubank" }, [mercadoPago, nubank]),
		).toEqual({ exact: [nubank], similar: [] });
		// Even the same lender's unrelated amount is not a candidate.
		expect(
			matchLocalLoans(contract, { institutionId: "nubank", name: "Nubank" }, [
				{ ...nubank, principal: 600, totalInstallments: 1 },
			]),
		).toEqual({ exact: [], similar: [] });
	});
	test("each receipt answers one payment", () => {
		const pairs = matchReceipts(
			[payment("a", "2026-02-10"), payment("b", "2026-02-12")],
			[receipt("r", "2026-02-11")],
			false,
		);
		expect(pairs.size).toBe(1);
	});
	test("a payroll payment is the salary up to a month before it", () => {
		const pairs = matchReceipts(
			[payment("a", "2026-02-28"), payment("b", "2026-03-28")],
			[receipt("r1", "2026-02-01"), receipt("r2", "2026-03-01")],
			true,
		);
		expect([...pairs]).toEqual([
			["a", "r1"],
			["b", "r2"],
		]);
		expect(matchReceipts([payment("a", "2026-02-28")], [receipt("r1", "2026-02-01")], false).size).toBe(
			0,
		);
	});
});

describe("portability", () => {
	const closed = loan({
		identity: "old",
		outstandingBalance: 0,
		paidInstallments: 3,
		payments: [payment("a", "2026-04-10", 110)],
		payroll: true,
	});
	const candidate = (identity: string, changes: Partial<RemoteLoan>) => ({
		loan: loan({ identity, payroll: true, startDate: "2026-04-20", ...changes }),
	});
	test("suggests the contract signed next for what was owed, preferring the same installments", () => {
		const right = candidate("right", { principal: 715, totalInstallments: 7 });
		expect(
			suggestSuccessor(closed, [
				candidate("renewed", { principal: 725, totalInstallments: 96 }),
				right,
				candidate("bigger", { principal: 3000 }),
				candidate("later", { principal: 715, startDate: "2026-09-20", totalInstallments: 7 }),
				candidate("cash", { payroll: false, principal: 715, totalInstallments: 7 }),
			]),
		).toBe(right);
	});
	test("suggests nothing when no contract fits", () => {
		expect(suggestSuccessor(closed, [candidate("bigger", { principal: 3000 })])).toBeNull();
	});
});
