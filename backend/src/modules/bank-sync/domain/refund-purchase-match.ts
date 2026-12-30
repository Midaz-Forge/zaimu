import { refundPurchaseWithinWindow } from "@zaimu/finance/credit-refund";
import { cnpjRoot } from "~/modules/stores/domain/cnpj";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";

export interface MatchableRefund {
	amountCents: number;
	date: string;
	id: string;
	/** Normalized names the refund's store goes by: the bank's and those of the stores holding its CNPJ. */
	storeNames: ReadonlySet<string>;
	/** Several stores share the CNPJ (a payment processor's), so it does not tell them apart. */
	sharedTaxId?: boolean;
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
	/** The principal without fixed fees (e.g. IOF) when a bank refunds them separately. */
	principalCents?: number;
}

/**
 * Who a refund's store is: the name on the record and those of the stores holding its CNPJ. When several stores
 * share the CNPJ and the record names one of them, only that one is the refund's.
 */
export function refundStoreIdentity(
	storeName: string | null,
	taxId: string | null,
	stores: readonly { name: string; storeId: string; taxId: string }[],
): Pick<MatchableRefund, "sharedTaxId" | "storeNames" | "taxId"> {
	const named = storeName ? normalizeStoreName(storeName).normalizedName : null;
	const holders = stores.filter(store => store.taxId === taxId);
	const own = holders.find(store => store.name === named)?.storeId;
	const sharedTaxId = Boolean(own) && holders.some(store => store.storeId !== own);
	return {
		sharedTaxId,
		storeNames: new Set([
			...(named ? [named] : []),
			...holders.filter(store => !sharedTaxId || store.storeId === own).map(store => store.name),
		]),
		taxId,
	};
}

/** The same company by CNPJ (branches included) or a purchase store the refund's store goes by. */
export const isRefundStore = (
	refund: Pick<MatchableRefund, "sharedTaxId" | "storeNames" | "taxId">,
	purchase: Pick<RefundablePurchase, "storeName" | "taxId">,
) =>
	Boolean(
		(!(refund.sharedTaxId && purchase.storeName) &&
			refund.taxId &&
			purchase.taxId &&
			cnpjRoot(refund.taxId) === cnpjRoot(purchase.taxId)) ||
		(purchase.storeName && refund.storeNames.has(normalizeStoreName(purchase.storeName).normalizedName)),
	);

/**
 * Pairs each refund with its purchase when the store, the full value and the date (the purchase's day or up to
 * six months earlier) leave a single candidate, and no other refund claims that same purchase.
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
				(purchase.totalCents === refund.amountCents ||
					purchase.principalCents === refund.amountCents) &&
				purchase.refundableCents >= refund.amountCents &&
				refundPurchaseWithinWindow(purchase.date, refund.date) &&
				isRefundStore(refund, purchase),
		);
		for (const { id } of candidates) claims.set(id, (claims.get(id) ?? 0) + 1);
		if (candidates.length === 1 && !candidates[0].pending)
			matches.push({ purchaseId: candidates[0].id, refundId: refund.id });
	}
	return matches.filter(match => claims.get(match.purchaseId) === 1);
}
