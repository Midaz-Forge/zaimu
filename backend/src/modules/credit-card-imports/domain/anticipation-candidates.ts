import { distributePurchaseCents } from "@zaimu/finance/credit-purchase";
import { hasMatchingInstallmentSum, importReconciliationToleranceCents } from "@zaimu/finance/credit-refund";
import { importedAnticipation } from "@zaimu/finance/imported-anticipation";
import { toleranceCentsPerInstallment } from "./credit-card-import-reconciliation";

export interface AnticipationCandidateShape {
	currentInstallment?: number;
	description: string;
	id: string;
	installmentAmountsCents?: readonly number[];
	installmentStatementDates?: ReadonlyArray<{ statementDate: string } | null>;
	installments: number;
	isSettled?: boolean;
	purchaseDate: Date | string;
	settledByPurchaseId?: null | string;
	totalAmount: number | string;
}

const dateKey = (value: Date | string) => new Date(value).toISOString().slice(0, 10);

function monthsBetween(earlierDate: string, laterDate: string) {
	const [eYear = 0, eMonth = 0] = earlierDate.split("-").map(Number);
	const [lYear = 0, lMonth = 0] = laterDate.split("-").map(Number);
	return (lYear - eYear) * 12 + (lMonth - eMonth);
}

/**
 * Installment amounts still open as of `statementDate`:
 * - `fromCurrent`: installments on or after `statementDate` (includes the current statement's installment).
 * - `afterCurrent`: installments strictly after `statementDate`.
 */
export function remainingInstallmentAmountsCents(
	candidate: AnticipationCandidateShape,
	statementDate: string,
): { afterCurrent: number[]; fromCurrent: number[] } {
	if (candidate.isSettled || candidate.settledByPurchaseId) {
		return { afterCurrent: [], fromCurrent: [] };
	}
	const plan =
		candidate.installmentAmountsCents && candidate.installmentAmountsCents.length > 0
			? [...candidate.installmentAmountsCents]
			: distributePurchaseCents(
					Math.round(Number(candidate.totalAmount) * 100),
					Math.max(1, candidate.installments),
				);

	if (candidate.id.startsWith("pending:")) {
		const current = Math.max(1, candidate.currentInstallment ?? 1);
		return {
			afterCurrent: plan.slice(current),
			fromCurrent: plan.slice(current - 1),
		};
	}

	const dates = candidate.installmentStatementDates;
	if (dates && dates.length === plan.length && dates.some(entry => entry !== null)) {
		const fromCurrent: number[] = [];
		const afterCurrent: number[] = [];
		const elapsed = Math.max(0, monthsBetween(dateKey(candidate.purchaseDate), statementDate));
		for (let i = 0; i < plan.length; i++) {
			const entry = dates[i];
			const amount = plan[i]!;
			if (entry) {
				if (entry.statementDate >= statementDate) fromCurrent.push(amount);
				if (entry.statementDate > statementDate) afterCurrent.push(amount);
			} else {
				if (i >= elapsed - 1) fromCurrent.push(amount);
				if (i >= elapsed) afterCurrent.push(amount);
			}
		}
		return { afterCurrent, fromCurrent };
	}

	const elapsed = Math.max(0, monthsBetween(dateKey(candidate.purchaseDate), statementDate));
	if (elapsed === 0) {
		return { afterCurrent: plan.slice(1), fromCurrent: plan };
	}
	return {
		afterCurrent: plan.slice(Math.min(plan.length, elapsed)),
		fromCurrent: plan.slice(Math.min(plan.length, elapsed - 1)),
	};
}

const sumCents = (amounts: readonly number[]) => amounts.reduce((sum, amount) => sum + amount, 0);

function hasMatchingInstallmentAmounts(
	remainingAmounts: readonly number[],
	anticipatedAmounts: readonly number[],
) {
	const count = anticipatedAmounts.length;
	if (remainingAmounts.length < count || count === 0) return false;
	const avgAnticipated = Math.round(sumCents(anticipatedAmounts) / count);
	for (let start = 0; start <= remainingAmounts.length - count; start++) {
		let exactOrder = true;
		let avgMatch = true;
		for (let offset = 0; offset < count; offset++) {
			const candidateAmount = remainingAmounts[start + offset]!;
			if (Math.abs(candidateAmount - anticipatedAmounts[offset]!) > toleranceCentsPerInstallment) {
				exactOrder = false;
			}
			if (Math.abs(candidateAmount - avgAnticipated) > toleranceCentsPerInstallment) {
				avgMatch = false;
			}
			if (!exactOrder && !avgMatch) break;
		}
		if (exactOrder || avgMatch) return true;
	}
	return false;
}

export interface SelectAnticipationCandidatesOptions {
	/** True when the anticipation is accompanied by a refund credit in the same import/statement. */
	hasCompanionRefundCredit?: boolean;
	statementDate?: string;
}

/**
 * Filter and rank candidates for an imported anticipation:
 * 1. Exclude settled purchases, purchases after the anticipation date, purchases with fewer remaining
 *    installments than anticipated, and purchases with no matching contiguous remaining installment sum.
 * 2. When completing a refund with a companion credit (`hasCompanionRefundCredit`), prefer candidates whose
 *    total remaining installment sum equals the anticipated sum (within the per-installment tolerance),
 *    discarding all others.
 * 3. Otherwise (standalone anticipation), prefer candidates whose remaining installment amounts match the
 *    anticipated installment amounts (within the per-installment tolerance), discarding all others.
 */
export function selectAnticipationCandidates<T extends AnticipationCandidateShape>(
	item: { description: string; purchaseDate: Date | string },
	candidates: readonly T[],
	options?: SelectAnticipationCandidatesOptions | string,
): { candidates: T[]; isStrongMatch: boolean } {
	const parts = importedAnticipation(item.description);
	if (!parts?.length) return { candidates: [], isStrongMatch: false };

	const resolvedOptions: SelectAnticipationCandidatesOptions =
		typeof options === "string" ? { statementDate: options } : (options ?? {});
	const anticipatedCount = parts.length;
	const anticipatedAmounts = parts.map(part => part.amountCents);
	const anticipatedSumCents = sumCents(anticipatedAmounts);
	const referenceDate = resolvedOptions.statementDate
		? dateKey(resolvedOptions.statementDate)
		: dateKey(item.purchaseDate);
	const itemDate = dateKey(item.purchaseDate);
	const remainingToleranceCents = Math.max(
		importReconciliationToleranceCents,
		toleranceCentsPerInstallment * anticipatedCount,
	);

	const eligible: Array<{
		afterCurrent: number[];
		candidate: T;
		fromCurrent: number[];
	}> = [];

	for (const candidate of candidates) {
		if (dateKey(candidate.purchaseDate) > itemDate) continue;
		const { afterCurrent, fromCurrent } = remainingInstallmentAmountsCents(candidate, referenceDate);
		if (fromCurrent.length < anticipatedCount) continue;
		if (!hasMatchingInstallmentSum(fromCurrent, anticipatedSumCents, remainingToleranceCents)) continue;
		eligible.push({ afterCurrent, candidate, fromCurrent });
	}

	if (!eligible.length) return { candidates: [], isStrongMatch: false };

	if (resolvedOptions.hasCompanionRefundCredit) {
		const remainingSumMatches = eligible.filter(({ afterCurrent, fromCurrent }) => {
			const matchesFromCurrent =
				Math.abs(sumCents(fromCurrent) - anticipatedSumCents) <= remainingToleranceCents;
			const matchesAfterCurrent =
				afterCurrent.length >= anticipatedCount &&
				Math.abs(sumCents(afterCurrent) - anticipatedSumCents) <= remainingToleranceCents;
			return matchesFromCurrent || matchesAfterCurrent;
		});

		if (remainingSumMatches.length > 0) {
			return {
				candidates: remainingSumMatches.map(entry => entry.candidate),
				isStrongMatch: true,
			};
		}
	} else {
		const installmentAmountMatches = eligible.filter(({ fromCurrent }) =>
			hasMatchingInstallmentAmounts(fromCurrent, anticipatedAmounts),
		);

		if (installmentAmountMatches.length > 0) {
			return {
				candidates: installmentAmountMatches.map(entry => entry.candidate),
				isStrongMatch: true,
			};
		}
	}

	return {
		candidates: eligible.map(entry => entry.candidate),
		isStrongMatch: false,
	};
}
