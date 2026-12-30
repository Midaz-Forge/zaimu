import { distributePurchaseCents } from "@zaimu/finance/credit-purchase";
import {
	isGenericImportedRefund,
	matchingGenericRefundSource,
	refundPurchaseNeedsConfirmation,
	refundPurchaseWithinWindow,
} from "@zaimu/finance/credit-refund";
import {
	correctedRefundInstallments,
	importedAnticipation,
	matchingAnticipatedTail,
	withoutImportedAnticipation,
} from "@zaimu/finance/imported-anticipation";

interface RefundSource {
	id: string;
	description: string;
	purchaseDate: string;
	refundableAmount: number;
	installments?: number;
	installmentAmountsCents?: readonly number[];
	storeName?: string | null;
	/** Imported refunds the server allows for this purchase: of its store (CNPJ or a known name) or of no known store. */
	storeItemIds?: readonly string[];
	/** Imported refunds already registered on this purchase, so approving them only links the import. */
	registeredItemIds?: readonly string[];
	totalAmount: number;
}

interface RefundItem {
	id?: string;
	description: string;
	installmentAmount: number;
	purchaseDate: string;
	storeName?: string | null;
	/** The purchase already linked to the refund, kept whatever its store. */
	reconciledCreditPurchaseId?: string | null;
}

const merchant = (value: string) =>
	withoutImportedAnticipation(value)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/gu, "")
		.toLowerCase()
		.replace(/^(?:reembolso|estorno|credito)\s*[-:]?\s*/u, "")
		.replace(/\s+bra$/u, "")
		.replace(/[^a-z0-9]/gu, "");

/** Suggest a unique original by its full total, with installment evidence when available. */
export function matchingRefundSource(
	item: RefundItem & { totalAmount?: number; installments?: number },
	sources: RefundSource[],
) {
	return matchRefundSource(
		item,
		eligibleRefundSources(item, sources).filter(source =>
			refundPurchaseWithinWindow(source.purchaseDate, item.purchaseDate),
		),
		"automatic",
	);
}

/** Suggest a unique original older than six months (up to eighteen) that the user must confirm. */
export function confirmableRefundSource(
	item: RefundItem & { totalAmount?: number; installments?: number },
	sources: RefundSource[],
) {
	return matchRefundSource(
		item,
		eligibleRefundSources(item, sources).filter(source =>
			refundPurchaseNeedsConfirmation(source.purchaseDate, item.purchaseDate),
		),
		"confirmation",
	);
}

function matchRefundSource(
	item: RefundItem & { totalAmount?: number; installments?: number },
	eligible: RefundSource[],
	window: "automatic" | "confirmation",
) {
	const registered = eligible.filter(source => source.registeredItemIds?.includes(item.id ?? ""));
	if (registered.length === 1) return registered[0];
	const cancellation = importedAnticipation(item.description);
	const cents = Math.round(Math.abs(item.installmentAmount) * 100);
	if (cancellation) {
		// Manual choices may need amount correction; automatic suggestions still require an exact plan.
		const exact = eligible.filter(
			source =>
				Math.round(source.refundableAmount * 100) >= cents &&
				Boolean(
					matchingAnticipatedTail(
						item.description,
						source.installmentAmountsCents ??
							distributePurchaseCents(
								Math.round(source.totalAmount * 100),
								source.installments ?? 1,
							),
					),
				),
		);
		return eligible.length === 1 && exact.length === 1 ? exact[0] : undefined;
	}
	if (isGenericImportedRefund(item.description)) return matchingGenericRefundSource(item, eligible, window);
	const sameTotal = eligible.filter(source => Math.round(source.totalAmount * 100) === cents);
	const named = sameTotal.filter(
		source =>
			merchant(source.description).length >= 3 &&
			merchant(source.description) === merchant(item.description) &&
			source.purchaseDate.slice(0, 10) === item.purchaseDate.slice(0, 10),
	);
	if (named.length) return named.length === 1 ? named[0] : undefined;
	// A refund naming its store already has only that store's purchases to choose from.
	if (item.storeName?.trim()) return sameTotal.length === 1 ? sameTotal[0] : undefined;
	// Renamed originals no longer carry the bank's merchant text: accept the full total only when
	// the bank text starts with the purchase's store (e.g. "AMAZONMKTPLC*..." for store "Amazon").
	const byStore = sameTotal.filter(source => {
		const store = source.storeName ? merchant(source.storeName) : "";
		return store.length >= 3 && merchant(item.description).startsWith(store);
	});
	return byStore.length === 1 ? byStore[0] : undefined;
}

/** A refund naming its store (bank sync) takes only that store's purchases; statement files name none. */
function isFromRefundStore(item: RefundItem, source: RefundSource) {
	if (source.id === item.reconciledCreditPurchaseId) return true;
	if (source.storeItemIds && item.id) return source.storeItemIds.includes(item.id);
	if (!item.storeName?.trim()) return true;
	return merchant(source.storeName ?? "") === merchant(item.storeName);
}

/** Refunds need their store, sufficient corrected balance and enough installments for imported evidence. */
export function eligibleRefundSources<T extends RefundSource>(item: RefundItem, sources: T[]) {
	const cents = Math.round(Math.abs(item.installmentAmount) * 100);
	if (!Number.isSafeInteger(cents) || cents <= 0) return [];
	const cancellation = importedAnticipation(item.description);
	const creditDate = item.purchaseDate.slice(0, 10);
	return sources.filter(source => {
		if (!isFromRefundStore(item, source)) return false;
		// Manual linking has no lower date limit; suggestions apply their own windows.
		if (source.purchaseDate.slice(0, 10) > creditDate) return false;
		const balance = Math.round(source.refundableAmount * 100);
		if (!Number.isSafeInteger(balance)) return false;
		if (!cancellation) return balance >= cents;
		const amounts =
			source.installmentAmountsCents ??
			distributePurchaseCents(Math.round(source.totalAmount * 100), source.installments ?? 1);
		if (amounts.length < cancellation.length) return false;
		const corrected = correctedRefundInstallments(item.description, amounts).reduce(
			(sum, amount) => sum + amount,
			0,
		);
		const refunded = Math.round(source.totalAmount * 100) - balance;
		return corrected - refunded >= cents;
	});
}

/** Purchases from the most recent to the oldest; equal dates keep the server order. */
export function sortRefundSourcesByDate<T extends RefundSource>(sources: readonly T[]) {
	return sources.toSorted((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
}
