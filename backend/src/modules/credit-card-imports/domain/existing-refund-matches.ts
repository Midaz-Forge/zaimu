import type { BookPurchase, BookRefund } from "@zaimu/finance/credit-book";
import { acceptsRefundIdentity } from "./existing-imported-refund";
import { uniquePurchaseMatches } from "./unique-purchase-matches";

export interface RefundMatchItem extends Record<string, unknown> {
	id: string;
	externalId: string;
	installmentAmount: number | string;
	installments?: number;
	purchaseDate: string | Date;
	reconciledCreditPurchaseId: string | null;
	refundReview: unknown;
}

export interface RefundMatchEvidence {
	/** Refunds other bank records hold, which another bank record can never be. */
	held?: (item: RefundMatchItem) => ReadonlySet<string>;
	/** Same invoice and store, for sources that date one credit on different days. */
	isSameCredit?: (item: RefundMatchItem, refund: BookRefund) => boolean;
}

/** Match existing financial facts only when both sides have a single claim. */
export function existingRefundMatches(
	items: RefundMatchItem[],
	refunds: readonly BookRefund[],
	purchases: readonly Pick<BookPurchase, "id" | "installmentAmountsCents" | "purchaseDate">[] = [],
	{ held, isSameCredit }: RefundMatchEvidence = {},
) {
	const plans = new Map(purchases.map(purchase => [purchase.id, purchase]));
	return uniquePurchaseMatches(
		new Map(
			items.map(item => {
				const identified = refunds.filter(refund => refund.externalId === item.externalId);
				const date = new Date(item.purchaseDate).toISOString().slice(0, 10);
				const compatible = (identified.length ? identified : refunds).filter(
					refund =>
						!refund.deletedAt &&
						acceptsRefundIdentity(refund.externalId, item.externalId) &&
						(refund.externalId === item.externalId || !held?.(item).has(refund.id)) &&
						refund.amountCents === Math.round(Math.abs(Number(item.installmentAmount)) * 100) &&
						(!item.reconciledCreditPurchaseId ||
							item.reconciledCreditPurchaseId === refund.purchaseId),
				);
				const sameDay = compatible.filter(refund => refund.creditDate === date);
				// Statements date a credit by its original purchase, so a refund credited later still
				// belongs to the purchase made on that date with the same installment plan.
				const ofOriginal = compatible.filter(refund => {
					const purchase = plans.get(refund.purchaseId);
					return (
						purchase?.purchaseDate === date &&
						refund.creditDate >= date &&
						(item.installments === undefined ||
							purchase.installmentAmountsCents.length === item.installments)
					);
				});
				if (sameDay.length || ofOriginal.length)
					return [item.id, sameDay.length ? sameDay : ofOriginal];
				return [item.id, compatible.filter(refund => isSameCredit?.(item, refund))];
			}),
		),
	).filter(([id]) => !items.find(item => item.id === id)?.refundReview);
}
