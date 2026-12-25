import { queryRaw } from "~/shared/infra/sql";

/** Transactions that came from a statement or bank sync, whose missing time may fall back to the date. */
export async function getImportedTransactionIds(transactionIds: string[]) {
	if (!transactionIds.length) return new Set<string>();
	const rows = await queryRaw<{ transactionId: string }>(
		`SELECT DISTINCT "transactionId" FROM "TransactionExternalReference" WHERE "transactionId"=ANY($1::text[])`,
		[transactionIds],
	);
	return new Set(rows.map(row => row.transactionId));
}

/**
 * Pairs the user refused, as sorted `id:id` keys: the ones refused between saved transactions and the ones refused
 * during statement review, found through the external ids their sides were saved with.
 */
export async function getRejectedTransferPairs(userId: string) {
	const rows = await queryRaw<{ firstTransactionId: string; secondTransactionId: string }>(
		`SELECT "firstTransactionId", "secondTransactionId"
		 FROM "TransactionTransferSuggestionRejection" WHERE "userId"=$1
		 UNION ALL
		 SELECT o."transactionId", i."transactionId"
		 FROM "TransactionImportTransferSuggestionRejection" r
		 JOIN "TransactionExternalReference" o
		   ON o."financialAccountId"=r."outgoingFinancialAccountId" AND o."externalId"=r."outgoingExternalId"
		 JOIN "TransactionExternalReference" i
		   ON i."financialAccountId"=r."incomingFinancialAccountId" AND i."externalId"=r."incomingExternalId"
		 WHERE r."userId"=$1`,
		[userId],
	);
	return new Set(rows.map(row => [row.firstTransactionId, row.secondTransactionId].sort().join(":")));
}
