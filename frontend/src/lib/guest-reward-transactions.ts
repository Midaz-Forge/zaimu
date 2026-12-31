import { type CreditBook, creditBookRewards } from "@zaimu/finance/credit-book";
import type { Transaction } from "./api";

/** Read-only statement entries for card cashback credits and their refund reversals in guest mode. */
export function guestRewardTransactions(
	books: readonly CreditBook[],
	accountIds: ReadonlySet<string>,
): Transaction[] {
	return books
		.flatMap(book => creditBookRewards(book))
		.flatMap(reward => {
			if (!accountIds.has(reward.cashbackAccountId)) return [];
			const raw =
				typeof reward.cashbackAmount === "string"
					? reward.cashbackAmount.replace(/^-/, "")
					: Math.abs(reward.cashbackAmount);
			if (!Number(raw)) return [];
			const income = reward.kind === "CREDIT";
			const label = reward.storeName?.trim() || reward.description?.trim() || "compra";
			const account = income
				? { destinationFinancialAccountId: reward.cashbackAccountId }
				: { originFinancialAccountId: reward.cashbackAccountId };
			return [
				{
					...account,
					amount: raw,
					bookingCurrency: reward.currency,
					createdAt: reward.createdAt,
					currency: reward.currency,
					date: reward.purchaseDate.slice(0, 10),
					description: income ? `Cashback - ${label}` : `Estorno de cashback - ${label}`,
					id: `cashback:${income ? "card" : "reversal"}:${reward.id}`,
					isHidden: false,
					rewardKind: income ? ("CARD" as const) : ("REVERSAL" as const),
					source: "FINANCIAL_ACCOUNT" as const,
					type: income ? ("INCOME" as const) : ("EXPENSE" as const),
				},
			];
		});
}
