import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { mergeTags } from "~/modules/tags/application/tag-text";
import { queryRaw } from "~/shared/infra/sql";

/** Global tags per store id, alphabetical. */
export async function tagsByStore(storeIds: readonly string[]) {
	const result = new Map<string, string[]>();
	if (!storeIds.length) return result;
	const rows = await queryRaw<{ storeId: string; tag: string }>(
		`SELECT "storeId","tag" FROM "StoreTag" WHERE "storeId"=ANY($1::varchar[]) ORDER BY "tag" COLLATE "C"`,
		[storeIds],
	);
	for (const { storeId, tag } of rows) result.set(storeId, [...(result.get(storeId) ?? []), tag]);
	return result;
}

export async function withTags<T extends { id: string }>(stores: readonly T[]) {
	const tags = await tagsByStore(stores.map(store => store.id));
	return stores.map(store => ({ ...store, tags: tags.get(store.id) ?? [] }));
}

/**
 * The tags of a new entry of this store: its own plus the store's global ones. Only for entries being created;
 * entries that already exist keep their tags.
 */
export async function withStoreTags(storeName: string | null | undefined, tags: readonly string[]) {
	const normalizedName = storeName ? normalizeStoreName(storeName).normalizedName : "";
	if (!normalizedName) return [...tags];
	const rows = await queryRaw<{ tag: string }>(
		`SELECT t."tag" FROM "Store" named JOIN "StoreTag" t ON t."storeId"=COALESCE(named."mergedIntoId", named."id")
		 WHERE named."normalizedName"=$1 ORDER BY t."tag" COLLATE "C"`,
		[normalizedName],
	);
	return mergeTags(
		tags,
		rows.map(row => row.tag),
	);
}
