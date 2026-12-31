import { queryRaw } from "~/shared/infra/sql";
import { descriptionKey } from "../domain/description-key";
import { resolveStore } from "./resolve-store";
import { listStorePatterns, listStoreRules, matchStoreRule, sharedStoreName } from "./store-rules";

/**
 * The catalog store of a company the bank named. A store users picked for this CNPJ wins over the one the sync
 * registered by itself. When several stores share the CNPJ nothing can tell them apart, so the answer is null and
 * the user chooses. A CNPJ seen for the first time is learnt together with the name the bank gave.
 */
export async function storeNameForTaxId(userId: string, taxId: string, bankName: string | null) {
	const links = await queryRaw<{ name: string; source: "AUTO" | "USER" }>(
		`SELECT s."name", t."source" FROM "StoreTaxId" t JOIN "Store" s ON s."id"=t."storeId" WHERE t."taxId"=$1`,
		[taxId],
	);
	const picked = links.filter(link => link.source === "USER");
	const choices = picked.length ? picked : links;
	if (choices.length) return choices.length === 1 ? choices[0].name : null;
	const store = bankName ? await resolveStore(userId, bankName) : null;
	if (!store) return null;
	await queryRaw(
		`INSERT INTO "StoreTaxId" ("storeId","taxId","source") VALUES ($1,$2,'AUTO') ON CONFLICT DO NOTHING`,
		[store.id, taxId],
	);
	return store.name;
}

/**
 * Learns from what the user did: when the entry of a bank record carries another store than the bank's name (e.g.
 * "Olx" changed to "OLX Brasil", or linked to a purchase that already had its store), that store gets the CNPJ.
 * Purchases named by a marketplace or by the beginning of their description teach nothing: the CNPJ may be the
 * restaurant's or seller's, never the marketplace's.
 */
export async function learnStoreTaxIds(userId: string) {
	const candidates = await queryRaw<{ description: string | null; storeId: string; taxId: string }>(
		`SELECT DISTINCT COALESCE(s."mergedIntoId", s."id") AS "storeId", entry."taxId", entry."description"
		 FROM (
		   SELECT r."snapshot"->>'storeTaxId' AS "taxId", r."snapshot"->>'storeName' AS "bankName", t."storeName" AS "localName", NULL::text AS "description"
		   FROM "BankSyncRecord" r JOIN "Transaction" t ON t."id"=r."localId" AND t."userId"=r."userId"
		   WHERE r."userId"=$1 AND r."state"='APPLIED' AND r."localKind"='TRANSACTION' AND t."type"='EXPENSE'
		   UNION ALL
		   SELECT r."snapshot"->>'storeTaxId', r."snapshot"->>'storeName', p."storeName", r."snapshot"->>'description'
		   FROM "BankSyncRecord" r JOIN "CreditPurchaseRecord" p ON p."id"=r."localId" AND p."userId"=r."userId"
		   WHERE r."userId"=$1 AND r."state"='APPLIED' AND r."localKind"='PURCHASE'
		 ) entry
		 CROSS JOIN LATERAL (SELECT
		   lower(regexp_replace(btrim(normalize(entry."localName", NFKC)), '\\s+', ' ', 'g')) AS "local",
		   lower(regexp_replace(btrim(normalize(COALESCE(entry."bankName", ''), NFKC)), '\\s+', ' ', 'g')) AS "bank") names
		 JOIN "Store" s ON s."normalizedName"=names."local"
		 WHERE entry."taxId" IS NOT NULL AND names."local"<>names."bank"`,
		[userId],
	);
	if (!candidates.length) return 0;
	const [rules, patterns] = await Promise.all([listStoreRules(userId), listStorePatterns()]);
	const taught = candidates.filter(({ description }) => {
		if (!description) return true;
		const key = descriptionKey(description);
		const rule = matchStoreRule(rules, key);
		return (!rule || rule.position === "EXACT") && !sharedStoreName(patterns, key);
	});
	const learnt = await queryRaw<{ storeId: string }>(
		`INSERT INTO "StoreTaxId" ("storeId","taxId","source") SELECT DISTINCT pair."storeId", pair."taxId", 'USER'
		 FROM unnest($1::text[], $2::text[]) AS pair("storeId","taxId") ON CONFLICT DO NOTHING RETURNING "storeId"`,
		[taught.map(row => row.storeId), taught.map(row => row.taxId)],
	);
	return learnt.length;
}

/**
 * Gives each CNPJ that no store holds yet to the catalog store the bank names it by most often. Only stores that
 * already exist are used, and only spending counts: a payer never becomes a store.
 */
export async function linkBankNamedStores() {
	const linked = await queryRaw<{ storeId: string }>(
		`INSERT INTO "StoreTaxId" ("storeId","taxId","source")
		 SELECT DISTINCT ON (named."taxId") COALESCE(s."mergedIntoId", s."id"), named."taxId", 'AUTO'
		 FROM (
		   SELECT r."snapshot"->>'storeTaxId' AS "taxId",
		     lower(regexp_replace(btrim(normalize(r."snapshot"->>'storeName', NFKC)), '\\s+', ' ', 'g')) AS "name", count(*) AS "uses"
		   FROM "BankSyncRecord" r
		   WHERE r."snapshot"->>'storeTaxId' IS NOT NULL AND r."state"='APPLIED'
		     AND (r."localKind" IN ('PURCHASE','REFUND') OR (r."localKind"='TRANSACTION' AND (r."snapshot"->>'amount')::numeric<0))
		   GROUP BY 1, 2
		 ) named
		 JOIN "Store" s ON s."normalizedName"=named."name"
		 WHERE NOT EXISTS (SELECT 1 FROM "StoreTaxId" t WHERE t."taxId"=named."taxId")
		 ORDER BY named."taxId", named."uses" DESC, s."id"
		 ON CONFLICT DO NOTHING RETURNING "storeId"`,
	);
	return linked.length;
}

/** Stores sharing the CNPJ of the bank record behind an entry or an import item: the likely choices for it. */
export function storesForBankEntry(userId: string, entryId: string) {
	return queryRaw<{ id: string; name: string }>(
		`SELECT DISTINCT s."id", s."name" FROM "BankSyncRecord" r
		 JOIN "StoreTaxId" t ON t."taxId"=r."snapshot"->>'storeTaxId' JOIN "Store" s ON s."id"=t."storeId"
		 WHERE r."userId"=$1 AND (r."localId"=$2 OR r."reviewItemId"=$2) ORDER BY s."name", s."id"`,
		[userId, entryId],
	);
}
