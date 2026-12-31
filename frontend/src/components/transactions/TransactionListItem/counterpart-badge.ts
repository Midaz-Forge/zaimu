import type { Transaction } from "@/lib/api";
import type { TransactionBadgeAccount } from "./TransactionBadges";

/**
 * The other side of a transfer between people: an ordinary account badge (the viewer's nickname wins) while the
 * viewer has access to that account, which is when the API sends its name; otherwise only the person.
 */
export function getCounterpartBadge(
	transaction: Pick<
		Transaction,
		| "counterpartAccountName"
		| "counterpartAccountType"
		| "counterpartFinancialAccountId"
		| "counterpartOwnerImage"
		| "counterpartOwnerName"
		| "counterpartUserId"
	>,
	nicknames: ReadonlyMap<string, string>,
	fallbackPersonName: string,
): TransactionBadgeAccount | undefined {
	const id = transaction.counterpartFinancialAccountId ?? transaction.counterpartUserId;
	if (!id) return undefined;
	if (transaction.counterpartAccountName)
		return {
			id,
			name: nicknames.get(id) || transaction.counterpartAccountName,
			type: (transaction.counterpartAccountType ?? undefined) as TransactionBadgeAccount["type"],
		};
	const name = transaction.counterpartOwnerName || fallbackPersonName;
	return { id, name, person: { image: transaction.counterpartOwnerImage ?? undefined, name } };
}
