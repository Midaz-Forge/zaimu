import type { QueryClient } from "@tanstack/react-query";
import type { TransactionImportSummary } from "./api";
import { type CacheIdentity, getCurrentCacheIdentity, queryKeys } from "./query-cache";
import { refreshQueries } from "./refresh-queries";

/** The server's order: fewest pending items first, the account imported into most recently first among equals. */
const precedes = (left: TransactionImportSummary, right: TransactionImportSummary) =>
	left.pendingItemCount !== right.pendingItemCount
		? left.pendingItemCount < right.pendingItemCount
		: Date.parse(left.createdAt) >= Date.parse(right.createdAt);

/**
 * Puts an account's pending statement import the server just created (or added to) in the pending list,
 * in the server's order. A list nobody loaded yet is left to its first read.
 */
export function upsertPendingTransactionImport(
	client: QueryClient,
	identity: CacheIdentity,
	summary: TransactionImportSummary,
) {
	client.setQueryData<TransactionImportSummary[]>(
		queryKeys.transactionImports.pending(identity),
		current => {
			if (!current) return current;
			const rest = current.filter(item => item.id !== summary.id);
			const position = rest.findIndex(item => precedes(summary, item));
			return position === -1
				? [...rest, summary]
				: [...rest.slice(0, position), summary, ...rest.slice(position)];
		},
	);
}

/** Re-reads the pending list when pushed imports could not be confirmed. */
export const refreshPendingTransactionImports = (client: QueryClient, identity: CacheIdentity) =>
	refreshQueries(client, {
		queryKey: queryKeys.transactionImports.pending(identity),
		refetchType: "active",
	});

/**
 * Applies each file of a statement import batch to the pending list as the worker pushes it, while the
 * session that started it is still the current one; unconfirmed files re-read the list instead.
 */
export function pendingTransactionImportHandlers(client: QueryClient, identity: CacheIdentity) {
	const current = () => getCurrentCacheIdentity() === identity;
	return {
		onImported: (summary: TransactionImportSummary) => {
			if (current()) upsertPendingTransactionImport(client, identity, summary);
		},
		onUnconfirmed: () => {
			if (current()) void refreshPendingTransactionImports(client, identity).catch(() => undefined);
		},
	};
}
