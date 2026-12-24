import { isGenericImportedRefund, isImportedAnticipationDiscount } from "@zaimu/finance/credit-refund";
import {
	importedAnticipation,
	withImportedAnticipation,
	withoutImportedAnticipation,
} from "@zaimu/finance/imported-anticipation";

interface ImportPurchase {
	description: string;
	installmentAmount: number | string;
	installments: number;
	purchaseDate: Date | string;
	totalAmount: number | string;
	reconciledCreditPurchaseId?: string | null;
	/** Establishment the bank or the review named; identifies the merchant when descriptions differ. */
	storeName?: string | null;
}

const merchant = (description: string) =>
	withoutImportedAnticipation(description)
		.replace(/^\[import-source:[a-zA-Z0-9-]+\] /u, "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/gu, "")
		.toLowerCase()
		.replace(/^(?:reembolso|estorno|credito)\s*[-:]?\s*/u, "")
		.replace(/\s+bra$/u, "")
		.replace(/[^a-z0-9]/gu, "");
const compatibleSources = (a: ImportPurchase, b: ImportPurchase) => {
	if (
		a.reconciledCreditPurchaseId &&
		b.reconciledCreditPurchaseId &&
		a.reconciledCreditPurchaseId !== b.reconciledCreditPurchaseId
	)
		return false;
	const pendingA = a.description.match(/^\[import-source:([a-zA-Z0-9-]+)\] /u)?.[1];
	const pendingB = b.description.match(/^\[import-source:([a-zA-Z0-9-]+)\] /u)?.[1];
	return !pendingA || !pendingB || pendingA === pendingB;
};
const sameStore = (a?: string | null, b?: string | null) => Boolean(a && b && merchant(a) === merchant(b));
const sameMerchant = (a: ImportPurchase, b: ImportPurchase) =>
	(merchant(a.description).length >= 3 && merchant(a.description) === merchant(b.description)) ||
	sameStore(a.storeName, b.storeName);
const date = (value: Date | string) => new Date(value).toISOString().slice(0, 10);

export interface AnticipationRefundSource {
	description?: string;
	storeName?: string | null;
	id: string;
	purchaseDate: Date | string;
	totalAmount: number | string;
	installmentAmountsCents: readonly number[];
}

const anticipatedCents = (anticipation: ImportPurchase) =>
	importedAnticipation(anticipation.description)!.reduce((sum, part) => sum + part.amountCents, 0);
const creditCents = (credit: ImportPurchase) => Math.round(Math.abs(Number(credit.installmentAmount)) * 100);

/** An interest-amortization credit on/after the anticipation, smaller than the anticipated sum. */
function matchesDiscountCredit(anticipation: ImportPurchase, credit: ImportPurchase) {
	return (
		isImportedAnticipationDiscount(withoutImportedAnticipation(credit.description)) &&
		date(credit.purchaseDate) >= date(anticipation.purchaseDate) &&
		creditCents(credit) < anticipatedCents(anticipation)
	);
}

/** The only known purchase whose earlier installments plus the anticipated ones add up to exactly the credit. */
function fullPlanSource(
	anticipation: ImportPurchase,
	credit: ImportPurchase,
	sources: readonly AnticipationRefundSource[],
) {
	const pinned = anticipation.reconciledCreditPurchaseId ?? credit.reconciledCreditPurchaseId;
	const parts = importedAnticipation(anticipation.description)!.length;
	const matching = sources.filter(source => {
		const earlier = source.installmentAmountsCents.length - parts;
		return (
			(!pinned || source.id === pinned) &&
			(!source.description ||
				sameMerchant(
					{ ...anticipation, description: source.description, storeName: source.storeName },
					anticipation,
				)) &&
			importedAnticipation(anticipation.description)!.every(part => part.number > earlier) &&
			source.installmentAmountsCents.length === anticipation.installments &&
			earlier >= 0 &&
			date(source.purchaseDate) === date(anticipation.purchaseDate) &&
			source.installmentAmountsCents.slice(0, earlier).reduce((sum, cents) => sum + cents, 0) +
				anticipatedCents(anticipation) ===
				creditCents(credit)
		);
	});
	return matching.length === 1 ? matching[0] : undefined;
}

/** A credit naming the store after the purchase date needs the whole plan's exact value as proof. */
function matchesLaterStoreCredit(
	anticipation: ImportPurchase,
	credit: ImportPurchase,
	sources: readonly AnticipationRefundSource[],
) {
	return (
		date(credit.purchaseDate) > date(anticipation.purchaseDate) &&
		Boolean(fullPlanSource(anticipation, credit, sources))
	);
}

/** Amount comparison classifies compatible operations; unique pairing below prevents guessing. */
function matchesGenericCredit(anticipation: ImportPurchase, credit: ImportPurchase) {
	if (
		!isGenericImportedRefund(withoutImportedAnticipation(credit.description)) ||
		date(credit.purchaseDate) < date(anticipation.purchaseDate)
	)
		return false;
	const parts = importedAnticipation(anticipation.description)!;
	const cents = Math.round(Math.abs(Number(credit.installmentAmount)) * 100);
	return parts.reduce((sum, part) => sum + part.amountCents, 0) <= cents;
}

/** Pair unique compatible operations; ambiguous credits remain separate for review. */
export function anticipationRefundPairs<T extends ImportPurchase>(
	purchases: T[],
	sources: readonly AnticipationRefundSource[] = [],
) {
	const anticipations = purchases.filter(
		p => Number(p.installmentAmount) > 0 && importedAnticipation(p.description),
	);
	const credits = purchases.filter(
		p => Number(p.installmentAmount) < 0 && !importedAnticipation(p.description),
	);
	const matches = anticipations.flatMap(anticipation => {
		const installments = importedAnticipation(anticipation.description)!;
		const amount = installments.reduce((sum, part) => sum + part.amountCents, 0);
		return credits
			.filter(
				credit =>
					compatibleSources(anticipation, credit) &&
					(matchesDiscountCredit(anticipation, credit) ||
						(Math.round(Math.abs(Number(credit.installmentAmount)) * 100) >= amount &&
							(matchesGenericCredit(anticipation, credit) ||
								(sameMerchant(credit, anticipation) &&
									(date(credit.purchaseDate) === date(anticipation.purchaseDate) ||
										matchesLaterStoreCredit(anticipation, credit, sources)))))),
			)
			.map(credit => {
				const matching = sources.filter(
					source =>
						!matchesDiscountCredit(anticipation, credit) &&
						matchesGenericCredit(anticipation, credit) &&
						(!credit.reconciledCreditPurchaseId ||
							source.id === credit.reconciledCreditPurchaseId) &&
						(!anticipation.reconciledCreditPurchaseId ||
							source.id === anticipation.reconciledCreditPurchaseId) &&
						source.installmentAmountsCents.length >= installments.length &&
						date(source.purchaseDate) === date(anticipation.purchaseDate) &&
						Math.round(Number(source.totalAmount) * 100) ===
							Math.round(Math.abs(Number(credit.installmentAmount)) * 100),
				);
				return {
					anticipation,
					credit,
					installments,
					sourceId: matchesDiscountCredit(anticipation, credit)
						? undefined
						: matching.length === 1
							? matching[0]!.id
							: !matchesGenericCredit(anticipation, credit) &&
								  matchesLaterStoreCredit(anticipation, credit, sources)
								? fullPlanSource(anticipation, credit, sources)!.id
								: undefined,
				};
			});
	});
	const anticipationCounts = new Map<T, number>();
	const creditCounts = new Map<T, number>();
	for (const pair of matches) {
		anticipationCounts.set(pair.anticipation, (anticipationCounts.get(pair.anticipation) ?? 0) + 1);
		creditCounts.set(pair.credit, (creditCounts.get(pair.credit) ?? 0) + 1);
	}
	return matches.filter(
		pair => anticipationCounts.get(pair.anticipation) === 1 && creditCounts.get(pair.credit) === 1,
	);
}

/** Preserve installment evidence for reconciliation, without imposing a cancellation policy. */
export function combineAnticipationRefunds<T extends ImportPurchase>(
	purchases: T[],
	sources: readonly AnticipationRefundSource[] = [],
): T[] {
	const pairs = anticipationRefundPairs(purchases, sources);
	const removed = new Set(pairs.map(pair => pair.anticipation));
	const refunds = new Map(pairs.map(pair => [pair.credit, pair]));
	return purchases
		.filter(p => !removed.has(p))
		.map(p => {
			const pair = refunds.get(p);
			return pair
				? {
						...p,
						description: withImportedAnticipation(p.description, pair.installments),
						installments: pair.anticipation.installments,
						reconciledCreditPurchaseId:
							p.reconciledCreditPurchaseId ??
							pair.anticipation.reconciledCreditPurchaseId ??
							pair.sourceId,
						totalAmount: -Math.abs(Number(p.installmentAmount)),
					}
				: p;
		});
}
