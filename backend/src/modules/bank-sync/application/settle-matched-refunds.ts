import { importedAnticipation } from "@zaimu/finance/imported-anticipation";
import { approveReviewedRefund } from "~/modules/credit-card-imports/application/refund-review";
import { readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { HttpException } from "~/shared/errors";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import { matchRefundPurchases } from "../domain/refund-purchase-match";

interface RefundDraft extends Record<string, unknown> {
	amount: string;
	date: string;
	description: string;
	id: string;
	importId: string;
	storeName: string | null;
	taxId: string | null;
}
const cents = (amount: number | string) => Math.round(Math.abs(Number(amount)) * 100);

/**
 * Approves the bank sync refunds of a card whose store, full value and date leave a single purchase. It looks at
 * every untouched draft, not only at what this read returned: a purchase approved later settles an older refund.
 * Drafts the user edited or already reviewed, and anything ambiguous, stay in the review. Returns how many settled.
 */
export async function settleMatchedRefunds(userId: string, creditCardId: string) {
	const drafts = await queryRaw<RefundDraft>(
		`SELECT i."id", i."creditCardImportId" AS "importId", to_char(i."purchaseDate",'YYYY-MM-DD') AS "date", i."installmentAmount"::text AS "amount", i."description", r."snapshot"->>'storeName' AS "storeName", r."snapshot"->>'storeTaxId' AS "taxId"
		 FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" JOIN "BankSyncRecord" r ON r."reviewItemId"=i."id"
		 WHERE b."userId"=$1 AND b."creditCardId"=$2 AND b."provider"='BANK_SYNC' AND b."status"='PENDING' AND r."state"='REVIEW' AND r."snapshot"->>'operation'='REFUND'
		   AND i."installmentAmount"<0 AND i."refundReview" IS NULL AND i."reconciledCreditPurchaseId" IS NULL
		   AND COALESCE(jsonb_array_length(to_jsonb(i."editedFields")),0)=0 AND COALESCE(jsonb_array_length(to_jsonb(i."metadataMissing")),0)=0
		 ORDER BY i."purchaseDate", i."id"`,
		[userId, creditCardId],
	);
	const refunds = drafts.filter(
		draft => (draft.taxId || draft.storeName) && !importedAnticipation(draft.description),
	);
	if (!refunds.length) return 0;
	const [stores, purchaseTaxIds, pending, book] = [
		await queryRaw<{ name: string; taxId: string }>(
			`SELECT t."taxId", n."normalizedName" AS "name" FROM "StoreTaxId" t JOIN "Store" n ON n."id"=t."storeId" OR n."mergedIntoId"=t."storeId" WHERE t."taxId"=ANY($1::text[])`,
			[refunds.flatMap(draft => draft.taxId ?? [])],
		),
		await queryRaw<{ purchaseId: string; taxId: string }>(
			`SELECT DISTINCT ON ("localId") "localId" AS "purchaseId", "snapshot"->>'storeTaxId' AS "taxId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "localKind"='PURCHASE' AND "state"='APPLIED' AND "snapshot"->>'storeTaxId' IS NOT NULL ORDER BY "localId", "updatedAt" DESC`,
			[userId],
		),
		await queryRaw<{
			date: string;
			id: string;
			storeName: string | null;
			taxId: string | null;
			total: string;
		}>(
			`SELECT i."id", to_char(i."purchaseDate",'YYYY-MM-DD') AS "date", i."totalAmount"::text AS "total", i."storeName", r."snapshot"->>'storeTaxId' AS "taxId"
			 FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" LEFT JOIN "BankSyncRecord" r ON r."reviewItemId"=i."id"
			 WHERE b."userId"=$1 AND b."creditCardId"=$2 AND b."status"='PENDING' AND i."installmentAmount">0 AND NOT i."isStatementCharge" AND i."reconciledCreditPurchaseId" IS NULL`,
			[userId, creditCardId],
		),
		await readCreditBook(userId, creditCardId),
	];
	const taxIdOf = new Map(purchaseTaxIds.map(row => [row.purchaseId, row.taxId]));
	const refundedCents = new Map<string, number>();
	for (const refund of book.refunds)
		if (!refund.deletedAt)
			refundedCents.set(
				refund.purchaseId,
				(refundedCents.get(refund.purchaseId) ?? 0) + refund.amountCents,
			);
	const matches = matchRefundPurchases(
		refunds.map(draft => ({
			amountCents: cents(draft.amount),
			date: draft.date,
			id: draft.id,
			storeNames: new Set([
				...(draft.storeName ? [normalizeStoreName(draft.storeName).normalizedName] : []),
				...stores.filter(store => store.taxId === draft.taxId).map(store => store.name),
			]),
			taxId: draft.taxId,
		})),
		[
			...book.purchases.map(purchase => ({
				date: purchase.purchaseDate,
				id: purchase.id,
				pending: false,
				refundableCents: purchase.totalAmountCents - (refundedCents.get(purchase.id) ?? 0),
				storeName: purchase.storeName ?? null,
				taxId: taxIdOf.get(purchase.id) ?? null,
				totalCents: purchase.totalAmountCents,
			})),
			...pending.map(item => ({
				date: item.date,
				id: item.id,
				pending: true,
				refundableCents: cents(item.total),
				storeName: item.storeName,
				taxId: item.taxId,
				totalCents: cents(item.total),
			})),
		],
	);
	let settled = 0;
	for (const { purchaseId, refundId } of matches) {
		const { importId } = refunds.find(draft => draft.id === refundId)!;
		await executeRaw("SAVEPOINT settle_refund");
		try {
			await approveReviewedRefund(userId, importId, refundId, { purchaseId });
			settled++;
		} catch (error) {
			await executeRaw("ROLLBACK TO SAVEPOINT settle_refund");
			// What still needs a decision (e.g. how to refund the open installments) is the user's to take.
			if (
				!(error instanceof RangeError) &&
				(!(error instanceof HttpException) || ![400, 404, 409, 422].includes(error.statusCode))
			)
				throw error;
		}
		await executeRaw("RELEASE SAVEPOINT settle_refund");
	}
	return settled;
}
