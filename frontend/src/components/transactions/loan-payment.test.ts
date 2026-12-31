import { expect, test } from "bun:test";
import type { LoanContractBook, LoanReceipt } from "@zaimu/finance/loan-contract";
import { laterLoanOperation, loanPaidBy, payableLoans } from "./loan-payment";

const receipt = (row: Partial<LoanReceipt>) => ({ kind: "PAYMENT", ...row }) as LoanReceipt;
const loan = (id: string, receipts: LoanReceipt[] = [], effectiveDate = "2026-01-10") => ({
	contractBook: {
		receipts,
		versions: [{ effectiveDate, reason: "CREATE", revision: 1 }],
	} as unknown as LoanContractBook,
	id,
	remainingInstallments: 2,
});

test("finds the loan a transaction already pays", () => {
	const loans = [loan("other"), loan("paid", [receipt({ id: "r1", transactionId: "t1" })])];
	expect(loanPaidBy(loans, "t1")?.id).toBe("paid");
	expect(loanPaidBy(loans, "t2")).toBeUndefined();
});

test("a reversed payment frees the transaction", () => {
	const receipts = [
		receipt({ id: "r1", transactionId: "t1" }),
		receipt({ id: "r2", kind: "REVERSAL", reversesId: "r1", transactionId: "t1" }),
	];
	expect(loanPaidBy([loan("reversed", receipts)], "t1")).toBeUndefined();
});

test("offers only editable loans of the account's owner with pending installments", () => {
	const loans = [
		loan("own"),
		{ ...loan("settled"), remainingInstallments: 0 },
		{ ...loan("view"), access: "VIEW", ownerId: "b" },
		{ ...loan("shared"), access: "EDIT", ownerId: "b" },
	];
	expect(payableLoans(loans, { id: "account" }).map(row => row.id)).toEqual(["own"]);
	expect(payableLoans(loans, { access: "EDIT", ownerId: "b" }).map(row => row.id)).toEqual(["shared"]);
});

test("reports an operation after the transaction, never one on the same day", () => {
	expect(laterLoanOperation(loan("a"), "2026-01-09")).toEqual({
		date: "2026-01-10",
		reason: "CREATE",
	});
	expect(laterLoanOperation(loan("a"), "2026-01-10")).toBeNull();
	expect(laterLoanOperation(undefined, "2026-01-09")).toBeNull();
});

test("an edit saved without changes does not lock out earlier days", () => {
	const version = (effectiveDate: string, revision: number) => ({
		effectiveDate,
		reason: "EDIT",
		revision,
		schedule: [{ id: `${revision}:1`, number: 1, principal: 100 }],
		terms: { startDate: "2026-01-01" },
	});
	const book = {
		revision: 2,
		versions: [{ ...version("2026-01-01", 1), reason: "CREATE" }, version("2026-01-20", 2)],
	} as unknown as LoanContractBook;
	expect(laterLoanOperation({ contractBook: book }, "2026-01-09")).toBeNull();
});

test("a real contract alteration still requires later payments", () => {
	const book = {
		revision: 2,
		versions: [
			{
				effectiveDate: "2026-01-01",
				reason: "CREATE",
				revision: 1,
				schedule: [],
				terms: { total: 100 },
			},
			{ effectiveDate: "2026-01-20", reason: "EDIT", revision: 2, schedule: [], terms: { total: 90 } },
		],
	} as unknown as LoanContractBook;
	expect(laterLoanOperation({ contractBook: book }, "2026-01-09")).toEqual({
		date: "2026-01-20",
		reason: "EDIT",
	});
});
