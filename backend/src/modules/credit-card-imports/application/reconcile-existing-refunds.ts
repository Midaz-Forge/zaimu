import { findBookStatement } from "@zaimu/finance/credit-book";
import { bankHeldRefunds, matchRefundStores } from "~/modules/bank-sync/application/refund-stores";
import { readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { db, executeStatement, queryRows } from "~/shared/infra/sql";
import { isBankSyncIdentity } from "../domain/existing-imported-refund";
import { existingRefundMatches, type RefundMatchItem } from "../domain/existing-refund-matches";

/** Caller holds the card lock; approval still attaches identity and applies any reviewed cancellation. */
export async function reconcileExistingRefunds(userId: string, importId: string, cardId: string) {
	const items: (RefundMatchItem & { storeName: string | null })[] = await queryRows(
		db.sql.public.CreditCardImportItem.select(
			"id",
			"editedFields",
			"externalId",
			"installmentAmount",
			"installments",
			"purchaseDate",
			"reconciledCreditPurchaseId",
			"refundReview",
			"storeName",
		)
			.where((fields, functions) =>
				functions.and(
					functions.eq(fields.creditCardImportId, importId),
					functions.lt(fields.installmentAmount, "0"),
				),
			)
			.build(),
	);
	if (!items.length) return;
	const book = await readCreditBook(userId, cardId);
	const heldByBank = items.some(item => isBankSyncIdentity(item.externalId))
		? await bankHeldRefunds(userId)
		: new Set<string>();
	const none = new Set<string>();
	const refunded = new Set(book.refunds.map(refund => refund.purchaseId));
	const purchases = new Map(book.purchases.map(purchase => [purchase.id, purchase]));
	const { itemsBySource, named } = await matchRefundStores(
		userId,
		items,
		book.purchases
			.filter(purchase => refunded.has(purchase.id))
			.map(({ id, storeName }) => ({ id, storeName: storeName ?? null })),
	);
	const invoices = new Map(
		items.map(item => [
			item.id,
			findBookStatement(book, new Date(item.purchaseDate).toISOString().slice(0, 10))?.id,
		]),
	);
	const matches = existingRefundMatches(items, book.refunds, book.purchases, {
		held: item => (isBankSyncIdentity(item.externalId) ? heldByBank : none),
		isSameCredit: (item, refund) =>
			invoices.get(item.id) === refund.creditStatementId &&
			(item.reconciledCreditPurchaseId === refund.purchaseId ||
				(named.has(item.id)
					? Boolean(itemsBySource.get(refund.purchaseId)?.includes(item.id))
					: // A statement file names no store: only the whole value of the purchase tells it.
						!isBankSyncIdentity(item.externalId) &&
						purchases.get(refund.purchaseId)?.totalAmountCents === refund.amountCents)),
	});
	for (const [id, refund] of matches)
		await executeStatement(
			db.sql.public.CreditCardImportItem.update({
				reconciledCreditPurchaseId: refund.purchaseId,
				refundReview: { policy: refund.policy, purchaseId: refund.purchaseId },
				updatedAt: new Date(),
			})
				.where((fields, functions) =>
					functions.and(functions.eq(fields.id, id), functions.eq(fields.refundReview, null)),
				)
				.build(),
		);
}
