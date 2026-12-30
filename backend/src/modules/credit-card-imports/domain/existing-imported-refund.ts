import {
	addBookRefund,
	type CreditBook,
	findBookStatement,
	updateBookRefund,
} from "@zaimu/finance/credit-book";
import { HttpException } from "../../../shared/errors/HttpException";

interface ImportedRefund {
	amount: number;
	creditDate: string;
	externalId: string;
	canceledInstallmentNumbers?: number[];
	/** Refunds other bank records already hold: two bank records are two credits. */
	heldRefundIds?: ReadonlySet<string>;
	policy?: "KEEP_INSTALLMENTS" | "CANCEL_FUTURE_INSTALLMENTS";
}

export const isBankSyncIdentity = (externalId: string) => externalId.startsWith("banksync:");

/** A refund can take another identity when it has none, or when the bank sync and a statement file each saw it. */
export const acceptsRefundIdentity = (current: string | null | undefined, incoming: string) =>
	!current || current === incoming || isBankSyncIdentity(current) !== isBankSyncIdentity(incoming);

/** A refund already on the purchase that is this same credit, whoever recorded it first. */
export function existingImportedRefund(book: CreditBook, purchaseId: string, input: ImportedRefund) {
	const amountCents = Math.round(input.amount * 100);
	const active = book.refunds.filter(refund => !refund.deletedAt);
	const identified = active.find(refund => refund.externalId === input.externalId);
	if (identified)
		return identified.purchaseId === purchaseId &&
			identified.creditDate === input.creditDate &&
			identified.amountCents === amountCents
			? identified
			: undefined;
	const compatible = active.filter(
		refund =>
			refund.purchaseId === purchaseId &&
			refund.amountCents === amountCents &&
			!input.heldRefundIds?.has(refund.id) &&
			acceptsRefundIdentity(refund.externalId, input.externalId),
	);
	const sameDay = compatible.filter(refund => refund.creditDate === input.creditDate);
	if (sameDay.length) return sameDay.length === 1 ? sameDay[0] : undefined;
	// A statement dates a credit by its original purchase, so a refund booked later is the same one.
	const purchaseDate = book.purchases.find(purchase => purchase.id === purchaseId)?.purchaseDate;
	const later = compatible.filter(
		refund => purchaseDate === input.creditDate && refund.creditDate > input.creditDate,
	);
	if (later.length) return later.length === 1 ? later[0] : undefined;
	// Sources date one credit a few days apart; the invoice it lands on is the same.
	const invoice = findBookStatement(book, input.creditDate);
	const sameInvoice = compatible.filter(refund => invoice && refund.creditStatementId === invoice.id);
	return sameInvoice.length === 1 ? sameInvoice[0] : undefined;
}

export function approveImportedRefund(book: CreditBook, purchaseId: string, input: ImportedRefund) {
	const purchase = book.purchases.find(purchase => purchase.id === purchaseId);
	if (purchase && purchase.purchaseDate > input.creditDate)
		throw new HttpException("A compra original não pode ser posterior ao reembolso", 400);
	const existing = existingImportedRefund(book, purchaseId, input);
	if (!existing && book.refunds.some(refund => !refund.deletedAt && refund.externalId === input.externalId))
		throw new HttpException(
			"Este crédito importado já está vinculado a outro reembolso. Revise o reembolso existente",
			409,
		);
	if (!existing) {
		const refund = addBookRefund(book, purchaseId, input);
		refund.externalId = input.externalId;
		return refund;
	}
	if (input.canceledInstallmentNumbers?.length)
		updateBookRefund(book, purchaseId, existing.id, {
			canceledInstallmentNumbers: input.canceledInstallmentNumbers,
		});
	// The bank record keeps its own link to the refund, so the file identity stays to recognize a reimport.
	if (!existing.externalId || !isBankSyncIdentity(input.externalId)) existing.externalId = input.externalId;
	existing.updatedAt = new Date().toISOString();
	return existing;
}
