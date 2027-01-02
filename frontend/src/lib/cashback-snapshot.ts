import {
	cardRuleValues,
	rewardInternationalRate,
	rewardSpending,
} from "@zaimu/finance/institution-card-rules";
import { roundMoney } from "@zaimu/finance/money";
import { primaryCurrency } from "./account-assets";
import type { CreditCard } from "./api";
import { guestRate } from "./currency-conversion";
import { localAccountCardRules, localRuleRewardAccount } from "./institution-card-rules";
import { localAccounts, type StorageOwner } from "./localStorage";

export async function guestCashbackSnapshot(
	card: Partial<
		Pick<
			CreditCard,
			| "financialAccountId"
			| "cashbackAccountId"
			| "cashbackRate"
			| "cashbackYieldPeriod"
			| "cashbackYieldReferencePercentage"
			| "cashbackYieldReferenceRate"
		>
	> &
		ReturnType<typeof rewardSpending> &
		ReturnType<typeof rewardInternationalRate>,
	total: number,
	source: string,
	date: string,
	{
		owner,
		purchaseCurrency = source,
		rate = guestRate,
	}: { owner?: StorageOwner; purchaseCurrency?: string; rate?: typeof guestRate } = {},
) {
	if (card.financialAccountId) {
		const sourceAccount = await localAccounts.getById(card.financialAccountId, owner);
		if (!sourceAccount) throw new Error("Conta do cartão indisponível");
		const rules = localAccountCardRules(sourceAccount.data, date);
		card = {
			...card,
			...cardRuleValues(rules),
			...rewardSpending(rules),
			...rewardInternationalRate(rules),
			cashbackAccountId: await localRuleRewardAccount(sourceAccount.data, rules, owner),
		};
	}
	const international = purchaseCurrency !== source;
	const cashbackRate =
		international && card.cashbackInternationalRate ? card.cashbackInternationalRate : card.cashbackRate;
	if (!card.cashbackAccountId || !cashbackRate) return {};
	const account = await localAccounts.getById(card.cashbackAccountId, owner);
	if (!account) throw new Error("Conta de recompensa indisponível");
	const currency = primaryCurrency(account.data) ?? "BRL";
	const spent = card.cashbackSpendCurrency ?? currency;
	const factor = spent === source ? 1 : await rate(date, source, spent);
	return {
		cashbackAccountId: card.cashbackAccountId,
		cashbackAmount: roundMoney(
			((total * cashbackRate) / (card.cashbackSpendAmount ?? 100)) * factor,
			currency,
		),
		cashbackCurrency: currency,
		cashbackYieldPeriod: card.cashbackYieldPeriod ?? null,
		cashbackYieldReferencePercentage: card.cashbackYieldReferencePercentage ?? null,
		cashbackYieldReferenceRate: card.cashbackYieldReferenceRate ?? null,
	};
}
