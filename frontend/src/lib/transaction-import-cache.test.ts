import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { TransactionImportSummary } from "./api";

if (!globalThis.window)
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { location: { origin: "http://localhost" } },
	});
const { upsertPendingTransactionImport } = await import("./transaction-import-cache");
const { queryKeys } = await import("./query-cache");

const identity = "user:1" as const;
const key = queryKeys.transactionImports.pending(identity);
const summary = (account: string, pendingItemCount: number, day: number): TransactionImportSummary => ({
	accountName: account,
	createdAt: new Date(Date.UTC(2026, 11, day)).toISOString(),
	fileName: account,
	financialAccountId: account,
	firstDate: "2026-11-01",
	id: `account:${account}`,
	lastDate: "2026-11-30",
	pendingItemCount,
});
const ids = (client: QueryClient) =>
	client.getQueryData<TransactionImportSummary[]>(key)?.map(item => item.financialAccountId);

test("a new account is placed in the server's order: fewest items, then most recently imported", () => {
	const client = new QueryClient();
	client.setQueryData(key, [summary("a", 1, 1), summary("b", 3, 5), summary("c", 3, 2)]);
	upsertPendingTransactionImport(client, identity, summary("d", 3, 3));
	upsertPendingTransactionImport(client, identity, summary("e", 9, 1));
	upsertPendingTransactionImport(client, identity, summary("f", 0, 1));
	expect(ids(client)).toEqual(["f", "a", "b", "d", "c", "e"]);
});

test("an account imported into again is replaced and moved to its new place", () => {
	const client = new QueryClient();
	client.setQueryData(key, [summary("a", 1, 1), summary("b", 3, 5), summary("c", 4, 2)]);
	upsertPendingTransactionImport(client, identity, summary("a", 3, 6));
	expect(ids(client)).toEqual(["a", "b", "c"]);
	expect(client.getQueryData<TransactionImportSummary[]>(key)?.[0]?.pendingItemCount).toBe(3);
	upsertPendingTransactionImport(client, identity, summary("b", 8, 7));
	expect(ids(client)).toEqual(["a", "c", "b"]);
});

test("a list nobody loaded is left to its first read", () => {
	const client = new QueryClient();
	upsertPendingTransactionImport(client, identity, summary("a", 1, 1));
	expect(client.getQueryData(key)).toBeUndefined();
});
