import type { CreditPurchase } from "@/lib/api";

export function isVisibleStatementPurchase(purchase: Pick<CreditPurchase, "isRefund" | "installmentAmount">) {
	return !purchase.isRefund || purchase.installmentAmount < 0;
}

type GroupablePurchase = Pick<
	CreditPurchase,
	"id" | "installments" | "isForecast" | "isRefund" | "isStatementCharge" | "parentId" | "purchaseId"
>;

/** Key of the purchase an installment belongs to, or null when the row never joins a group. */
export function getInstallmentGroupKey(purchase: GroupablePurchase) {
	if (purchase.isRefund || purchase.isForecast || purchase.isStatementCharge) return null;
	if (purchase.installments <= 1) return null;
	return purchase.purchaseId ?? purchase.parentId ?? purchase.id;
}

export type GroupedEntry<E> = { entry: E; type: "single" } | { entries: E[]; key: string; type: "group" };

/**
 * Collapses two or more installments of the same purchase found in one statement (anticipated
 * installments) into one group placed where the first of them appeared; order is preserved.
 */
export function groupInstallmentEntries<E>(
	entries: E[],
	getPurchase: (entry: E) => GroupablePurchase | null,
): GroupedEntry<E>[] {
	const keyOf = (entry: E) => {
		const purchase = getPurchase(entry);
		return purchase ? getInstallmentGroupKey(purchase) : null;
	};
	const members = new Map<string, E[]>();
	for (const entry of entries) {
		const key = keyOf(entry);
		if (!key) continue;
		const list = members.get(key);
		if (list) list.push(entry);
		else members.set(key, [entry]);
	}
	const emitted = new Set<string>();
	const result: GroupedEntry<E>[] = [];
	for (const entry of entries) {
		const key = keyOf(entry);
		const group = key ? members.get(key) : undefined;
		if (!key || !group || group.length < 2) result.push({ entry, type: "single" });
		else if (!emitted.has(key)) {
			emitted.add(key);
			result.push({ entries: group, key, type: "group" });
		}
	}
	return result;
}

/** "1–10", "3–4, 7": consecutive installment numbers collapse into ranges. */
export function formatInstallmentRanges(numbers: number[]) {
	const sorted = [...new Set(numbers)].toSorted((left, right) => left - right);
	const ranges: string[] = [];
	for (let index = 0; index < sorted.length;) {
		let end = index;
		while (sorted[end + 1] === sorted[end]! + 1) end++;
		ranges.push(end === index ? `${sorted[index]}` : `${sorted[index]}–${sorted[end]}`);
		index = end + 1;
	}
	return ranges.join(", ");
}
