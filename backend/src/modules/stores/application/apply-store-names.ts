import type { withRawTransaction } from "~/shared/infra/sql";

type Query = Parameters<Parameters<typeof withRawTransaction>[0]>[0];

/** Every table naming a store, and where a bank sync record keeps the copy of the row it wrote. */
const NAMED_ROWS = [
	{ snapshot: { id: "localId", key: "entity" }, table: "Transaction" },
	{ snapshot: { id: "localId", key: "entity" }, table: "CreditPurchaseRecord" },
	{ snapshot: { id: "reviewItemId", key: "review" }, table: "TransactionImportItem" },
	{ snapshot: { id: "reviewItemId", key: "review" }, table: "CreditCardImportItem" },
	{ snapshot: null, table: "Recurrence" },
	{ snapshot: null, table: "Loan" },
	{ snapshot: null, table: "MonthlyBudget" },
] as const;

/**
 * Entries belong to a store through its name, unique in the catalog together with the older names that lead to it.
 * After a rename or a merge every entry takes the name of the store it belongs to now; without `storeId`, all stores
 * are checked. The copy bank sync compares against follows the entry when both were equal, so the change is not
 * mistaken for an edit of the user. Separated financial history is protected and keeps its name.
 */
export async function applyStoreNames(query: Query, storeId: string | null = null) {
	let updated = 0;
	for (const { snapshot, table } of NAMED_ROWS) {
		const follow = snapshot
			? `, followed AS (
			     UPDATE "BankSyncRecord" r SET "appliedSnapshot"=jsonb_set(r."appliedSnapshot"::jsonb, '{${snapshot.key}}', renamed."after")
			     FROM renamed JOIN outdated ON outdated."id"=renamed."id"
			     WHERE r."${snapshot.id}"=renamed."id" AND r."appliedSnapshot"::jsonb->'${snapshot.key}'=outdated."before"
			   )`
			: "";
		const [row] = await query<{ count: number }>(
			`WITH outdated AS (
			   SELECT e."id", kept."name", to_jsonb(e) AS "before"
			   FROM "${table}" e
			   JOIN "Store" named ON named."normalizedName"=lower(regexp_replace(btrim(normalize(e."storeName", NFKC)), '\\s+', ' ', 'g'))
			   JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id")
			   WHERE e."storeName"<>kept."name" AND ($1::text IS NULL OR kept."id"=$1)
			     AND NOT EXISTS (SELECT 1 FROM "DetachedFinancialRecord" d WHERE d."entityType"='${table}' AND d."entityId"=e."id")
			 ), renamed AS (
			   UPDATE "${table}" e SET "storeName"=outdated."name", "updatedAt"=now() FROM outdated WHERE e."id"=outdated."id"
			   RETURNING e."id", to_jsonb(e) AS "after"
			 )${follow}
			 SELECT count(*)::int AS "count" FROM renamed`,
			[storeId],
		);
		updated += row?.count ?? 0;
	}
	return updated;
}
