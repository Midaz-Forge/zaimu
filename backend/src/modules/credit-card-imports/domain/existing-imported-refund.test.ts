import { expect, test } from "bun:test";
import {
	addBookRefund,
	type CreditBook,
	creditBookEntries,
	newBookPurchase,
	removeBookRefund,
} from "@zaimu/finance/credit-book";
import { approveImportedRefund, existingImportedRefund } from "./existing-imported-refund";

function newBook(): CreditBook {
	return {
		card: {
			dueDay: 21,
			id: "card",
			ignoreStatementsBefore: null,
			institutionId: null,
			statementDay: 15,
			userId: "owner",
		},
		charges: [],
		installments: [],
		payments: [],
		purchases: [],
		refunds: [],
		statements: [],
	};
}

test("explicit import review reuses manual refund, cancels exact tail and preserves identity on repeat", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Riser",
		installments: 8,
		purchaseDate: "2026-08-08",
		totalAmount: 249,
	});
	purchase.installmentAmountsCents = [3116, ...Array(7).fill(3112)];
	const manual = addBookRefund(book, purchase.id, {
		amount: 249,
		creditDate: "2026-09-04",
		policy: "KEEP_INSTALLMENTS",
	});
	const input = {
		amount: 249,
		canceledInstallmentNumbers: [2, 3, 4, 5, 6, 7, 8],
		creditDate: "2026-09-04",
		externalId: "bank-refund",
	};
	expect(existingImportedRefund(book, purchase.id, { ...input, amount: 248.99 })).toBeUndefined();
	const approved = approveImportedRefund(book, purchase.id, input);
	expect(approved.id).toBe(manual.id);
	expect(book.refunds).toHaveLength(1);
	expect(approved.externalId).toBe("bank-refund");
	expect(approved.policy).toBe("CANCEL_FUTURE_INSTALLMENTS");
	expect(creditBookEntries(book).find(row => row.id === manual.id)?.installmentAmount).toBe(-31.16);
	expect(creditBookEntries(book).filter(row => row.isReimbursed)).toHaveLength(7);
	expect(approveImportedRefund(book, purchase.id, input).id).toBe(manual.id);
	expect(
		existingImportedRefund(book, purchase.id, { ...input, externalId: "different-bank-credit" }),
	).toBeUndefined();
});

test("bank identity takes precedence over an identical manual partial refund", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Purchase",
		installments: 1,
		purchaseDate: "2026-08-01",
		totalAmount: 200,
	});
	const input = { amount: 47.26, creditDate: "2026-08-28", externalId: "bank-partial-refund" };
	const approved = approveImportedRefund(book, purchase.id, input);
	addBookRefund(book, purchase.id, input);
	expect(approveImportedRefund(book, purchase.id, input).id).toBe(approved.id);
	expect(book.refunds).toHaveLength(2);
});

test("conflicting active bank identities cannot create another partial refund", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Purchase",
		installments: 1,
		purchaseDate: "2026-08-01",
		totalAmount: 200,
	});
	const other = newBookPurchase(book, {
		description: "Other",
		installments: 1,
		purchaseDate: "2026-08-01",
		totalAmount: 200,
	});
	const input = { amount: 47.26, creditDate: "2026-08-28", externalId: "bank-partial-refund" };
	approveImportedRefund(book, purchase.id, input);
	for (const changes of [{ amount: 7.3 }, { creditDate: "2026-08-29" }]) {
		expect(() => approveImportedRefund(book, purchase.id, { ...input, ...changes })).toThrow(
			"já está vinculado",
		);
	}
	expect(existingImportedRefund(book, other.id, input)).toBeUndefined();
	expect(() => approveImportedRefund(book, other.id, input)).toThrow("já está vinculado");

	expect(book.refunds).toHaveLength(1);
});

test("deleted refund does not block a new explicit import approval", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Purchase",
		installments: 1,
		purchaseDate: "2026-08-01",
		totalAmount: 200,
	});
	const input = { amount: 47.26, creditDate: "2026-08-28", externalId: "bank-partial-refund" };
	const original = approveImportedRefund(book, purchase.id, input);
	const createdAt = original.createdAt;
	removeBookRefund(book, purchase.id, original.id);
	expect(creditBookEntries(book).some(entry => entry.id === original.id)).toBe(false);
	const restored = approveImportedRefund(book, purchase.id, input);
	expect(restored.id).not.toBe(original.id);
	expect(original.createdAt).toBe(createdAt);
	expect(restored.deletedAt).toBeNull();
	expect(book.refunds.filter(refund => !refund.deletedAt)).toHaveLength(1);
	expect(creditBookEntries(book).find(entry => entry.id === restored.id)?.installmentAmount).toBe(-47.26);
	expect(approveImportedRefund(book, purchase.id, input).id).toBe(restored.id);
	expect(book.refunds.filter(refund => !refund.deletedAt)).toHaveLength(1);
});

test("new approval after deletion preserves refunds above the purchase total", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Purchase",
		installments: 1,
		purchaseDate: "2026-08-01",
		totalAmount: 50,
	});
	const input = { amount: 47.26, creditDate: "2026-08-28", externalId: "bank-partial-refund" };
	const original = approveImportedRefund(book, purchase.id, input);
	removeBookRefund(book, purchase.id, original.id);
	addBookRefund(book, purchase.id, { amount: 10, creditDate: "2026-08-28" });
	const restored = approveImportedRefund(book, purchase.id, input);
	expect(restored.amountCents).toBe(4726);
	expect(restored.deletedAt).toBeNull();
	expect(original.deletedAt).not.toBeNull();
	expect(original.externalId).toBe(input.externalId);
	expect(book.refunds).toHaveLength(3);
});

test("import approval rejects purchases after the refund and accepts the same day", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Original",
		installments: 1,
		purchaseDate: "2026-10-12",
		totalAmount: 257.8,
	});
	const input = { amount: 257.8, creditDate: "2026-10-10", externalId: "bank-credit" };
	expect(() => approveImportedRefund(book, purchase.id, input)).toThrow("posterior ao reembolso");
	expect(book.refunds).toHaveLength(0);
	expect(approveImportedRefund(book, purchase.id, { ...input, creditDate: "2026-10-12" }).purchaseId).toBe(
		purchase.id,
	);
});

test("import approval links purchases older than six months, since manual linking has no date limit", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Original",
		installments: 1,
		purchaseDate: "2025-04-07",
		totalAmount: 257.8,
	});
	const input = { amount: 257.8, creditDate: "2026-10-08", externalId: "bank-credit" };
	expect(approveImportedRefund(book, purchase.id, input).purchaseId).toBe(purchase.id);
	expect(book.refunds).toHaveLength(1);
});

test("a refund booked after the purchase date is reused when the statement dates it by the purchase", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Capinha",
		installments: 5,
		purchaseDate: "2026-09-29",
		totalAmount: 56.73,
	});
	const manual = addBookRefund(book, purchase.id, {
		amount: 56.73,
		canceledInstallmentNumbers: [2, 3, 4, 5],
		creditDate: "2026-10-15",
	});
	const approved = approveImportedRefund(book, purchase.id, {
		amount: 56.73,
		creditDate: "2026-09-29",
		externalId: "bank-refund",
	});
	expect(approved.id).toBe(manual.id);
	expect(book.refunds).toHaveLength(1);
	expect(approved.externalId).toBe("bank-refund");
	expect(approved.canceledInstallmentNumbers).toEqual([2, 3, 4, 5]);
});

test("the bank and a statement file dating one credit days apart share the refund, within the invoice", () => {
	const book = newBook();
	const purchase = newBookPurchase(book, {
		description: "Phone",
		installments: 10,
		purchaseDate: "2026-05-29",
		totalAmount: 2375.77,
	});
	const file = addBookRefund(book, purchase.id, {
		amount: 2375.77,
		creditDate: "2026-06-04",
		policy: "KEEP_INSTALLMENTS",
	});
	file.externalId = "credit-card:v1:file";
	const bank = { amount: 2375.77, creditDate: "2026-06-05", externalId: "banksync:credit" };
	expect(existingImportedRefund(book, purchase.id, bank)?.id).toBe(file.id);
	for (const changes of [
		{ creditDate: "2026-06-20" },
		{ externalId: "credit-card:v1:another" },
		{ heldRefundIds: new Set([file.id]) },
	])
		expect(existingImportedRefund(book, purchase.id, { ...bank, ...changes })).toBeUndefined();
	expect(approveImportedRefund(book, purchase.id, bank).externalId).toBe("credit-card:v1:file");
	expect(book.refunds).toHaveLength(1);
	// The other way around, the file identity replaces the bank's: the bank record links by the refund id.
	file.externalId = "banksync:credit";
	approveImportedRefund(book, purchase.id, { ...bank, externalId: "credit-card:v1:file" });
	expect(file.externalId).toBe("credit-card:v1:file");
});
