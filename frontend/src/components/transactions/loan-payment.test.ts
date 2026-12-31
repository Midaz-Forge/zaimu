import { expect, test } from "bun:test";
import type { LoanContractBook, LoanReceipt } from "@zaimu/finance/loan-contract";
import { laterLoanOperation, loanPaidBy, payableLoans } from "./loan-payment";

const receipt = (row: Partial<LoanReceipt>) => ({ kind: "PAYMENT", ...row }) as LoanReceipt;
const loan = (id: string, receipts: LoanReceipt[] = [], effectiveDate = "2026-01-10") => ({
	contractBook: { receipts, versions: [{ effectiveDate }] } as unknown as LoanContractBook,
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
	expect(laterLoanOperation(loan("a"), "2026-01-09")).toBe("2026-01-10");
	expect(laterLoanOperation(loan("a"), "2026-01-10")).toBeNull();
	expect(laterLoanOperation(undefined, "2026-01-09")).toBeNull();
});
