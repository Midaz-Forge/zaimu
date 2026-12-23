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

const sameStore = (refund: MatchableRefund, purchase: RefundablePurchase) =>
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
