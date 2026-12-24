import { cnpjRoot } from "~/modules/stores/domain/cnpj";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";

export interface MatchableRefund {
	amountCents: number;
	date: string;
	id: string;
	/** Normalized names the refund's store goes by: the bank's and those of the stores holding its CNPJ. */
	storeNames: ReadonlySet<string>;
	taxId: string | null;
}
export interface RefundablePurchase {
	date: string;
	id: string;
	/** Still waiting in a review: it keeps the match from being unique, but cannot receive the refund yet. */
	pending: boolean;
	refundableCents: number;
	storeName: string | null;
	taxId: string | null;
	totalCents: number;
}

const sameStore = (
	refund: Pick<MatchableRefund, "storeNames" | "taxId">,
	purchase: Pick<RefundablePurchase, "storeName" | "taxId">,
) =>
	Boolean(
		(refund.taxId && purchase.taxId && cnpjRoot(refund.taxId) === cnpjRoot(purchase.taxId)) ||
		(purchase.storeName && refund.storeNames.has(normalizeStoreName(purchase.storeName).normalizedName)),
	);

/**
 * Pairs each refund with its purchase when the store, the full value and the date (the purchase's day or later)
 * leave a single candidate, and no other refund claims that same purchase. Anything else stays for the user.
 */
export function matchRefundPurchases(
	refunds: readonly MatchableRefund[],
	purchases: readonly RefundablePurchase[],
) {
	const claims = new Map<string, number>();
	const matches: { purchaseId: string; refundId: string }[] = [];
	for (const refund of refunds) {
		const candidates = purchases.filter(
			purchase =>
				purchase.totalCents === refund.amountCents &&
				purchase.refundableCents >= refund.amountCents &&
				purchase.date <= refund.date &&
				sameStore(refund, purchase),
		);
		for (const { id } of candidates) claims.set(id, (claims.get(id) ?? 0) + 1);
		if (candidates.length === 1 && !candidates[0].pending)
			matches.push({ purchaseId: candidates[0].id, refundId: refund.id });
	}
	return matches.filter(match => claims.get(match.purchaseId) === 1);
}

/** A later installment the bank billed ahead of the plan, waiting in the review. */
export interface AnticipatedDraft {
	amountCents: number;
	batchId: string;
	date: string;
	id: string;
	installmentNumber: number;
	installments: number;
	storeNames: ReadonlySet<string>;
	taxId: string | null;
}
export interface AnticipablePurchase {
	date: string;
	id: string;
	installmentAmountsCents: readonly number[];
	storeName: string | null;
	taxId: string | null;
}

/**
 * Pairs a refund with a purchase whose last installments the bank anticipated: two or more drafts of the refund's
 * review, without gaps up to the final one, of a same-store purchase made on their date, no later than the refund.
 * The refund must equal exactly the drafts plus the purchase's other installments: the registered total is only an
 * estimate when it came from one installment. Ambiguity on either side leaves everything in the review.
 */
export function matchAnticipatedRefunds<P extends AnticipablePurchase, D extends AnticipatedDraft>(
	refunds: readonly (MatchableRefund & { batchId: string })[],
	purchases: readonly P[],
	drafts: readonly D[],
) {
	const matches = refunds.flatMap(refund =>
		purchases.flatMap(purchase => {
			if (purchase.date > refund.date || !sameStore(refund, purchase)) return [];
			const amounts = purchase.installmentAmountsCents;
			const parts = drafts
				.filter(
					draft =>
						draft.batchId === refund.batchId &&
						draft.date === purchase.date &&
						draft.installments === amounts.length &&
						sameStore(draft, purchase),
				)
				.toSorted((a, b) => a.installmentNumber - b.installmentNumber);
			const start = amounts.length - parts.length;
			if (
				parts.length < 2 ||
				start < 0 ||
				parts.some((part, index) => part.installmentNumber !== start + index + 1)
			)
				return [];
			const total =
				amounts.slice(0, start).reduce((sum, amount) => sum + amount, 0) +
				parts.reduce((sum, part) => sum + part.amountCents, 0);
			return total === refund.amountCents
				? [{ parts, purchaseId: purchase.id, refundId: refund.id }]
				: [];
		}),
	);
	return matches.filter(
		match =>
			matches.filter(other => other.refundId === match.refundId).length === 1 &&
			matches.filter(other => other.purchaseId === match.purchaseId).length === 1,
	);
}
