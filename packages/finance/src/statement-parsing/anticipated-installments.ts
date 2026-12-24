import { hasCompleteImportedPlan, withImportedAnticipation } from "@zaimu/finance/imported-anticipation";
import type { CreditCardStatementPurchase } from "./credit-card-statement";
import { isRefundDescription } from "./entry-rules";
import { isInvoicePayment } from "./invoice-payment";

/** Force refund-labelled statement lines to negative amounts, for every provider. */
export function normalizeRefundSigns(purchases: CreditCardStatementPurchase[]) {
	return purchases.map(purchase =>
		isRefundDescription(purchase.description)
			? {
					...purchase,
					installmentAmount: -Math.abs(purchase.installmentAmount),
					totalAmount: -Math.abs(purchase.totalAmount),
				}
			: purchase,
	);
}

/**
 * Indexes of the lines that are installments of one purchase billed together: same date, description and plan, with
 * distinct numbers. Shared by the statement readers and by the pending review of any import.
 */
export function anticipatedInstallmentGroups(
	lines: readonly {
		currentInstallment: number;
		description: string;
		installmentAmount: number;
		installments: number;
		purchaseDate: string;
	}[],
) {
	const groups = new Map<string, number[][]>();
	for (const [index, line] of lines.entries()) {
		if (line.installments <= 1 || line.installmentAmount <= 0 || line.description.startsWith("FIN "))
			continue;
		const key = JSON.stringify([
			line.purchaseDate,
			line.description.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pt-BR"),
			line.installments,
		]);
		const candidates = groups.get(key) ?? [];
		// A repeated number starts another purchase, even with the same merchant and date.
		let group = candidates.at(-1);
		if (!group || group.some(i => lines[i]!.currentInstallment === line.currentInstallment)) {
			group = [];
			candidates.push(group);
		}
		group.push(index);
		groups.set(key, candidates);
	}
	return [...groups.values()].flat().filter(group => group.length > 1);
}

/** Multiple distinct installment numbers in one statement belong to one purchase. */
export function groupAnticipatedInstallments(purchases: CreditCardStatementPurchase[]) {
	purchases = normalizeRefundSigns(purchases);
	const groups = anticipatedInstallmentGroups(
		purchases.map(purchase => ({
			...purchase,
			purchaseDate: purchase.statementPurchaseDate ?? purchase.purchaseDate,
		})),
	);
	const replacements = new Map<number, CreditCardStatementPurchase>();
	const removed = new Set<number>();
	for (const indexes of groups) {
		const ordered = indexes
			.map(i => purchases[i]!)
			.toSorted((a, b) => a.currentInstallment - b.currentInstallment);
		const first = ordered[0]!;
		const knownCents = ordered.reduce((sum, p) => sum + Math.round(p.installmentAmount * 100), 0);
		const remaining = first.installments - ordered.length;
		replacements.set(indexes[0]!, {
			...first,
			description: withImportedAnticipation(
				first.description,
				ordered.map(p => ({
					amountCents: Math.round(p.installmentAmount * 100),
					number: p.currentInstallment,
				})),
			),
			totalAmount: (knownCents + remaining * Math.round(first.installmentAmount * 100)) / 100,
		});
		for (const index of indexes.slice(1)) removed.add(index);
	}
	const originalToGrouped = new Map<number, number>();
	const result: CreditCardStatementPurchase[] = [];
	for (const [index, purchase] of purchases.entries()) {
		if (removed.has(index) || isInvoicePayment(purchase.description)) continue;
		originalToGrouped.set(index, result.length);
		const { statementPurchaseDate: _, ...value } = replacements.get(index) ?? purchase;
		// A complete plan also supplies a separate original for explicit approval.
		if (hasCompleteImportedPlan(value.description, value.installments))
			result.push({ ...value, description: purchase.description });
		result.push(value);
	}
	return result.map(purchase =>
		purchase.financingSourceIndex === undefined
			? purchase
			: {
					...purchase,
					financingSourceIndex: originalToGrouped.get(purchase.financingSourceIndex),
				},
	);
}
