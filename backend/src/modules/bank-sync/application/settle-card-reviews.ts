import { isImportedAnticipationDiscount } from "@zaimu/finance/credit-refund";
import { importedAnticipation, withoutImportedAnticipation } from "@zaimu/finance/imported-anticipation";
import { purchaseStoreTaxIds, storesByTaxId } from "~/modules/bank-sync/application/refund-stores";
import {
	approveItems,
	normalizePendingCardImport,
} from "~/modules/credit-card-imports/application/import-service";
import { approveReviewedRefund } from "~/modules/credit-card-imports/application/refund-review";
import { readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { getCardTaxRuleForCard, IOF_INTERNATIONAL_CODE } from "~/modules/taxes/card-tax-rules";
import { HttpException } from "~/shared/errors";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import { matchCardTaxRefunds, matchesCardTaxDescription } from "../domain/card-tax-match";
import { matchRefundPurchases, refundStoreNames } from "../domain/refund-purchase-match";
import { autoAssociateCardTaxFees } from "./reconcile-card-taxes";

interface CardDraft extends Record<string, unknown> {
	amount: string;
	date: string;
	description: string;
	id: string;
	importId: string;
	purchaseId: string | null;
	reviewed: boolean;
	storeName: string | null;
	taxId: string | null;
}
const cents = (amount: number | string) => Math.round(Math.abs(Number(amount)) * 100);
const fixedFeeCents = (purchase: { fees?: { amount: number | string; type: string }[] }) =>
	(purchase.fees ?? [])
		.filter(fee => fee.type === "FIXED")
		.reduce((sum, fee) => sum + cents(fee.amount), 0);

/** Bank sync drafts nobody edited that are complete enough to be approved without a choice. */
const untouchedDrafts = (userId: string, creditCardId: string) =>
	queryRaw<CardDraft>(
		`SELECT i."id", i."creditCardImportId" AS "importId", to_char(i."purchaseDate",'YYYY-MM-DD') AS "date", i."installmentAmount"::text AS "amount", i."description", i."reconciledCreditPurchaseId" AS "purchaseId", i."refundReview" IS NOT NULL AS "reviewed", r."snapshot"->>'storeName' AS "storeName", r."snapshot"->>'storeTaxId' AS "taxId"
		 FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId"
		 JOIN LATERAL (SELECT x."snapshot" FROM "BankSyncRecord" x WHERE x."reviewItemId"=i."id" AND x."state"='REVIEW' ORDER BY x."id" LIMIT 1) r ON true
		 WHERE b."userId"=$1 AND b."creditCardId"=$2 AND b."provider"='BANK_SYNC' AND b."status"='PENDING'
		   AND COALESCE(jsonb_array_length(to_jsonb(i."editedFields")),0)=0 AND i."metadataMissing"::text IN ('[]','"[]"')
		 ORDER BY i."purchaseDate", i."id"`,
		[userId, creditCardId],
	);

/**
 * Puts the card's bank sync reviews through the rules of every card import and approves what leaves no choice:
 * anticipations of a single purchase, refunds that carry them or already exist, and refunds whose store, full value
 * and date leave one purchase. A purchase approved later settles an older draft. Returns how many settled.
 */
export async function settleCardReviews(userId: string, creditCardId: string) {
	const taxFees = await autoAssociateCardTaxFees(userId, creditCardId);
	const batches = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "CreditCardImport" WHERE "userId"=$1 AND "creditCardId"=$2 AND "provider"='BANK_SYNC' AND "status"='PENDING' ORDER BY "statementDate", "id"`,
		[userId, creditCardId],
	);
	if (!batches.length) return taxFees;
	for (const { id } of batches) await normalizePendingCardImport(userId, id, creditCardId);
	let settled = 0;
	/** Runs one approval; what still needs a decision is rolled back and left to the user. */
	const attempt = async (approve: () => Promise<unknown>) => {
		await executeRaw("SAVEPOINT settle_review");
		try {
			await approve();
			settled++;
		} catch (error) {
			await executeRaw("ROLLBACK TO SAVEPOINT settle_review");
			// What still needs a decision (e.g. how to refund the open installments) is the user's to take.
			if (
				!(error instanceof RangeError) &&
				(!(error instanceof HttpException) || ![400, 404, 409, 422].includes(error.statusCode))
			)
				throw error;
		}
		await executeRaw("RELEASE SAVEPOINT settle_review");
	};
	const drafts = await untouchedDrafts(userId, creditCardId);
	for (const draft of drafts)
		if (Number(draft.amount) > 0 && draft.purchaseId && importedAnticipation(draft.description))
			await attempt(() => approveItems(userId, draft.importId, draft.id));

	const rule = await getCardTaxRuleForCard(creditCardId, IOF_INTERNATIONAL_CODE);
	const isTaxRefund = (draft: CardDraft) =>
		Boolean(rule && Number(draft.amount) < 0 && matchesCardTaxDescription(draft.description, rule));
	const credits = drafts.filter(draft => Number(draft.amount) < 0);
	for (const draft of credits) {
		const { purchaseId } = draft;
		if (!purchaseId) continue;
		if (importedAnticipation(draft.description))
			await attempt(() =>
				approveReviewedRefund(userId, draft.importId, draft.id, {
					anticipate: true,
					...(isImportedAnticipationDiscount(withoutImportedAnticipation(draft.description)) && {
						policy: "KEEP_INSTALLMENTS" as const,
					}),
					purchaseId,
				}),
			);
		// Already on the card: approving only attaches the bank's identity to it.
		else if (draft.reviewed) await attempt(() => approveReviewedRefund(userId, draft.importId, draft.id));
	}

	const refunds = credits.filter(
		draft =>
			!draft.purchaseId &&
			!draft.reviewed &&
			(draft.taxId || draft.storeName) &&
			!importedAnticipation(draft.description) &&
			!isTaxRefund(draft),
	);
	if (!refunds.length && !rule) return taxFees + settled;
	const [stores, taxIdOf, pending, book] = [
		await storesByTaxId(refunds.flatMap(draft => draft.taxId ?? [])),
		await purchaseStoreTaxIds(userId),
		await queryRaw<{
			date: string;
			id: string;
			storeName: string | null;
			taxId: string | null;
			total: string;
		}>(
			`SELECT i."id", to_char(i."purchaseDate",'YYYY-MM-DD') AS "date", i."totalAmount"::text AS "total", i."storeName", r."snapshot"->>'storeTaxId' AS "taxId"
			 FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" LEFT JOIN "BankSyncRecord" r ON r."reviewItemId"=i."id"
			 WHERE b."userId"=$1 AND b."creditCardId"=$2 AND b."status"='PENDING' AND i."installmentAmount">0 AND NOT i."isStatementCharge" AND (i."reconciledCreditPurchaseId" IS NULL OR r."id" IS NOT NULL)`,
			[userId, creditCardId],
		),
		await readCreditBook(userId, creditCardId),
	];
	const refundedCents = new Map<string, number>();
	for (const refund of book.refunds)
		if (!refund.deletedAt)
			refundedCents.set(
				refund.purchaseId,
				(refundedCents.get(refund.purchaseId) ?? 0) + refund.amountCents,
			);
	const matches = refunds.length
		? matchRefundPurchases(
				refunds.map(draft => ({
					amountCents: cents(draft.amount),
					date: draft.date,
					id: draft.id,
					storeNames: refundStoreNames(draft.storeName, draft.taxId, stores),
					taxId: draft.taxId,
				})),
				[
					...book.purchases.map(purchase => {
						const fees = fixedFeeCents(purchase);
						return {
							date: purchase.purchaseDate,
							id: purchase.id,
							pending: false,
							refundableCents:
								purchase.totalAmountCents - (refundedCents.get(purchase.id) ?? 0),
							storeName: purchase.storeName ?? null,
							taxId: taxIdOf.get(purchase.id) ?? null,
							totalCents: purchase.totalAmountCents,
							...(fees > 0 ? { principalCents: purchase.totalAmountCents - fees } : {}),
						};
					}),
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
			)
		: [];
	for (const { purchaseId, refundId } of matches) {
		const { importId } = refunds.find(draft => draft.id === refundId)!;
		await attempt(() => approveReviewedRefund(userId, importId, refundId, { purchaseId }));
	}
	if (rule) {
		const taxRefunds = credits.filter(isTaxRefund);
		const taxMatches = matchCardTaxRefunds(
			taxRefunds.map(draft => ({
				amountCents: cents(draft.amount),
				date: draft.date,
				description: draft.description,
				id: draft.id,
			})),
			book.purchases.map(purchase => ({
				fees: (purchase.fees ?? [])
					.filter(fee => fee.type === "FIXED")
					.map(fee => ({ amountCents: cents(fee.amount), name: fee.name })),
				id: purchase.id,
				purchaseDate: purchase.purchaseDate,
				statementId: "",
				totalCents: purchase.totalAmountCents,
			})),
			rule,
		);
		for (const { purchaseId, refundId } of taxMatches) {
			const { importId } = taxRefunds.find(draft => draft.id === refundId)!;
			await attempt(() => approveReviewedRefund(userId, importId, refundId, { purchaseId }));
		}
	}
	return taxFees + settled;
}
