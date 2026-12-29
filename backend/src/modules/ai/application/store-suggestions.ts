import { listMissingStores } from "~/modules/bank-sync/application/missing-stores";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { queryRaw } from "~/shared/infra/sql";
import {
	MAX_MERCHANT_NAMES,
	type MerchantNormalizationDeps,
	normalizeMerchants,
} from "./merchant-normalization";

const MIN_CONFIDENCE = 0.7;
const STORE_VOCABULARY_LIMIT = 300;

/** Stores of the user's own card purchases, most used first: account entries may name people. */
const usedStores = async (userId: string) =>
	(
		await queryRaw<{ name: string }>(
			`SELECT "storeName" AS "name" FROM "CreditPurchaseRecord" WHERE "userId"=$1 AND btrim("storeName")<>'' GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT $2`,
			[userId, STORE_VOCABULARY_LIMIT],
		)
	).map(store => store.name);

/**
 * Asks AI for the store of descriptions nothing else explains. Only the user's pending descriptions are accepted, and
 * those that may name a person never leave. Suggests only: the user confirms each one, which creates the rule.
 */
export async function suggestStores(
	userId: string,
	keys: readonly string[],
	overrides: Partial<MerchantNormalizationDeps> = {},
) {
	const wanted = new Set(keys);
	const groups = (await listMissingStores(userId)).groups
		.filter(group => wanted.has(group.key) && group.aiEligible && !group.suggestion)
		.slice(0, MAX_MERCHANT_NAMES);
	if (!groups.length) return [];
	const results = await normalizeMerchants(
		userId,
		groups.map(group => group.description),
		{ stores: await usedStores(userId), ...overrides },
	);
	const usable = results.flatMap(({ confidence, name }, index) =>
		confidence >= MIN_CONFIDENCE
			? [
					{
						key: groups[index]!.key,
						normalizedName: normalizeStoreName(name).normalizedName,
						storeName: name,
					},
				]
			: [],
	);
	const catalog = new Map(
		(
			await queryRaw<{ name: string; normalizedName: string }>(
				`SELECT named."normalizedName", kept."name" FROM "Store" named JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id")
				 WHERE named."normalizedName"=ANY($1::text[])`,
				[usable.map(suggestion => suggestion.normalizedName)],
			)
		).map(store => [store.normalizedName, store.name]),
	);
	return usable.map(({ key, normalizedName, storeName }) => ({
		isNew: !catalog.has(normalizedName),
		key,
		storeName: catalog.get(normalizedName) ?? storeName,
	}));
}
