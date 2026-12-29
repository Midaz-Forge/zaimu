import { queryRaw } from "~/shared/infra/sql";
import { descriptionKey, marketplaceName } from "../domain/description-key";
import { resolveStore } from "./resolve-store";

export interface StoreRule extends Record<string, unknown> {
	description: string;
	id: string;
	storeName: string | null;
}

/** A renamed or merged store keeps its rules: they lead to the store that replaced it. */
const ruleSql = `SELECT r."id", r."description", kept."name" AS "storeName" FROM "StoreRule" r
	LEFT JOIN "Store" named ON named."id"=r."storeId"
	LEFT JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id")`;

export const listStoreRules = (userId: string) =>
	queryRaw<StoreRule>(`${ruleSql} WHERE r."userId"=$1 ORDER BY r."description" COLLATE "C"`, [userId]);

/** The store a card description leads to: the user's rule, else the marketplace it was bought through. */
export async function storeNameForDescription(userId: string, description: string) {
	const key = descriptionKey(description);
	const [rule] = await queryRaw<StoreRule>(`${ruleSql} WHERE r."userId"=$1 AND r."description"=$2`, [
		userId,
		key,
	]);
	// An ignored description has a rule without a store: the marketplace must not fill it again.
	if (rule) return rule.storeName;
	const marketplace = marketplaceName(key);
	return marketplace ? ((await resolveStore(userId, marketplace))?.name ?? null) : null;
}

export async function saveStoreRule(userId: string, key: string, storeId: string | null) {
	const [rule] = await queryRaw<{ id: string }>(
		`INSERT INTO "StoreRule" ("id","userId","description","storeId") VALUES ($1,$2,$3,$4)
		 ON CONFLICT ("userId","description") DO UPDATE SET "storeId"=EXCLUDED."storeId","updatedAt"=now() RETURNING "id"`,
		[crypto.randomUUID(), userId, key, storeId],
	);
	return rule.id;
}

export const deleteStoreRule = (userId: string, id: string) =>
	queryRaw<{ id: string }>(`DELETE FROM "StoreRule" WHERE "id"=$1 AND "userId"=$2 RETURNING "id"`, [
		id,
		userId,
	]);
