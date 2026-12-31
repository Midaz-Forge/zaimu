import { useOwnerName } from "@/components/sharing/use-owner-name";
import { useAccountNicknames } from "@/hooks/use-account-nicknames";
import type { Transaction } from "@/lib/api";
import { ownTransferSide } from "@/lib/contact-side";
import { getCounterpartBadge } from "./counterpart-badge";
import type { TransactionBadgeAccount } from "./TransactionBadges";

/** Account chips (origin, destination, other person), card payment, detached label and tags of a transaction row. */
export function useTransactionBadges(transaction: Transaction) {
	const nicknames = useAccountNicknames();
	const sharedOwnerName = useOwnerName(transaction.counterpartOwnerId ?? "");
	const isCreditCard = transaction.source === "CREDIT_CARD";
	if (transaction.debtShare?.mirror) {
		const accountId = transaction.debtShare.accountId ?? undefined;
		const name = transaction.type === "INCOME" ? transaction.destinationName : transaction.originName;
		const accountType =
			transaction.type === "INCOME"
				? transaction.destinationAccountType
				: transaction.originAccountType;
		return {
			accounts: accountId
				? [{ id: accountId, name: name || "Minha conta", type: accountType ?? undefined }]
				: [],
			creditCardPayment: undefined,
			creditorName: undefined,
			detachedLabel: undefined,
			tags: transaction.tags,
		};
	}
	const originName =
		(transaction.originFinancialAccountId
			? nicknames.get(transaction.originFinancialAccountId)
			: undefined) ||
		transaction.originName ||
		transaction.sourceName;
	const destinationName =
		(transaction.destinationFinancialAccountId
			? nicknames.get(transaction.destinationFinancialAccountId)
			: undefined) ||
		transaction.destinationName ||
		(transaction.type === "INCOME" ? transaction.sourceName : undefined);
	const counterpart = getCounterpartBadge(transaction, nicknames, sharedOwnerName);
	const otherPerson = (id: string): TransactionBadgeAccount => ({
		id,
		name: sharedOwnerName,
		person: { name: sharedOwnerName },
	});
	const ownSide: TransactionBadgeAccount = transaction.awaitingAccountSide
		? { id: "awaiting", name: "a escolher" }
		: {
				id:
					transaction.originFinancialAccountId ||
					transaction.destinationFinancialAccountId ||
					"account",
				name:
					(transaction.originFinancialAccountId ? originName : destinationName) ||
					(transaction.originFinancialAccountId ? "Conta de origem" : "Conta de destino"),
				rewardsKind:
					(transaction.originFinancialAccountId
						? transaction.originAccountRewardsKind
						: transaction.destinationAccountRewardsKind) ?? undefined,
				type:
					(transaction.originFinancialAccountId
						? transaction.originAccountType
						: transaction.destinationAccountType) ?? undefined,
			};
	const accounts: TransactionBadgeAccount[] =
		transaction.type === "TRANSFER" && counterpart
			? ownTransferSide(transaction) === "origin"
				? [ownSide, counterpart]
				: [counterpart, ownSide]
			: transaction.type === "TRANSFER"
				? [
						transaction.originFinancialAccountId
							? {
									id: transaction.originFinancialAccountId,
									name: originName || "Conta de origem",
									rewardsKind: transaction.originAccountRewardsKind ?? undefined,
									type: transaction.originAccountType ?? undefined,
								}
							: otherPerson("origin"),
						transaction.destinationFinancialAccountId
							? {
									id: transaction.destinationFinancialAccountId,
									name: destinationName || "Conta de destino",
									rewardsKind: transaction.destinationAccountRewardsKind ?? undefined,
									type: transaction.destinationAccountType ?? undefined,
								}
							: otherPerson("destination"),
					]
				: [
						{
							id:
								transaction.originFinancialAccountId ||
								transaction.destinationFinancialAccountId ||
								"account",
							name:
								(transaction.type === "INCOME" ? destinationName : originName) ||
								"Conta sem nome",
							rewardsKind:
								(transaction.type === "INCOME"
									? transaction.destinationAccountRewardsKind
									: transaction.originAccountRewardsKind) ?? undefined,
							type: isCreditCard
								? "CREDIT_CARD"
								: ((transaction.type === "INCOME"
										? transaction.destinationAccountType
										: transaction.originAccountType) ?? undefined),
						},
					];
	const detachedLabel =
		transaction.detachedKind === "CARD_PAYMENT" ? "Pagamento de fatura separado" : undefined;
	const tags = transaction.tags;
	const creditCardPayment =
		transaction.source !== "CREDIT_CARD" && transaction.paymentCreditCardId
			? {
					cardId: transaction.paymentCreditCardId,
					cardName: transaction.creditCardName || "Cartão de crédito",
					statementDate: transaction.creditCardStatementDate ?? undefined,
				}
			: undefined;

	// A store credit purchase leaves no account: the store is the creditor unless someone else finances it.
	if (transaction.source === "LOAN")
		return {
			accounts: [],
			creditCardPayment,
			creditorName: transaction.originName || transaction.storeName || undefined,
			detachedLabel,
			tags,
		};
	return { accounts, creditCardPayment, creditorName: undefined, detachedLabel, tags };
}
