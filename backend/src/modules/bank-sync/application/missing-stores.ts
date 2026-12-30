import { mutateCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { resolveStore } from "~/modules/stores/application/resolve-store";
import { proposeStoreEdit } from "~/modules/stores/application/store-proposals";
import {
	deleteStoreRule,
	listStorePatterns,
	listStoreRules,
	matchStoreRule,
	saveStoreRule,
	sharedStoreName,
} from "~/modules/stores/application/store-rules";
import {
	catalogMatcher,
	descriptionKey,
	isUsablePattern,
	mayNamePerson,
	patternKey,
	startsWithStoreName,
} from "~/modules/stores/domain/description-key";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { HttpException } from "~/shared/errors";
import type { CacheNamespace } from "~/shared/infra/cache";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { queryRaw } from "~/shared/infra/sql";
import type { MissingStoresReturn, StoreRuleDTO } from "../infra/BankSyncDTO";
import { lockConfiguration } from "./configuration";
import { localSnapshot } from "./local-snapshot";
import { refreshSiblingSnapshots } from "./process-record";
import { affectedUsers, SYNC_NAMESPACES } from "./sync";

interface PurchaseRow extends Record<string, unknown> {
	creditCardId: string;
	date: string;
	description: string;
	id: string;
	storeName: string | null;
}

/** The user's synced card purchases, once each, under the bank's description (the local one may have been edited). */
const syncedPurchases = (userId: string) =>
	queryRaw<PurchaseRow>(
		`SELECT DISTINCT ON (p."id") p."id", p."creditCardId", NULLIF(btrim(p."storeName"),'') AS "storeName",
		   to_char(p."purchaseDate",'YYYY-MM-DD') AS "date", r."snapshot"->>'description' AS "description"
		 FROM "BankSyncRecord" r JOIN "CreditPurchaseRecord" p ON p."id"=r."localId" AND p."userId"=r."userId"
		 JOIN "CreditCard" c ON c."id"=p."creditCardId" JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" AND a."userId"=p."userId"
		 WHERE r."userId"=$1 AND r."state"='APPLIED' AND r."localKind"='PURCHASE' AND r."snapshot"->>'operation'='PURCHASE'
		   AND NOT EXISTS (SELECT 1 FROM "DetachedFinancialRecord" d WHERE d."entityType"='CreditPurchaseRecord' AND d."entityId"=p."id")
		 ORDER BY p."id", r."id"`,
		[userId],
	);

/** Descriptions whose purchases have no store, with the store that the marketplace, the history or the catalog points to. */
export async function listMissingStores(userId: string): Promise<MissingStoresReturn> {
	const [purchases, rules, patterns, catalog] = await Promise.all([
		syncedPurchases(userId),
		listStoreRules(userId),
		listStorePatterns(),
		queryRaw<{ name: string }>(`SELECT "name" FROM "Store" WHERE "mergedIntoId" IS NULL`),
	]);
	const known = new Map<string, Map<string, string>>();
	const groups = new Map<string, { description: string; lastDate: string; purchases: number }>();
	for (const { date, description, storeName } of purchases) {
		const key = descriptionKey(description);
		if (storeName) {
			const stores = known.get(key) ?? new Map<string, string>();
			known.set(key, stores.set(normalizeStoreName(storeName).normalizedName, storeName));
			continue;
		}
		if (!key) continue;
		const group = groups.get(key);
		if (!group)
			groups.set(key, {
				description: description.replace(/\s+\d{1,2}\/\d{1,2}\s*$/, "").trim(),
				lastDate: date,
				purchases: 1,
			});
		else {
			group.purchases++;
			if (date > group.lastDate) group.lastDate = date;
		}
	}
	const fromCatalog = catalogMatcher(catalog.map(store => store.name));
	const suggest = (key: string): MissingStoresReturn["groups"][number]["suggestion"] => {
		const marketplace = sharedStoreName(patterns, key);
		if (marketplace) return { source: "MARKETPLACE", storeName: marketplace };
		const stores = known.get(key);
		if (stores?.size === 1) return { source: "HISTORY", storeName: [...stores.values()][0]! };
		const storeName = fromCatalog(key);
		return storeName ? { source: "CATALOG", storeName } : null;
	};
	return {
		groups: [...groups]
			.filter(([key]) => !matchStoreRule(rules, key))
			.map(([key, group]) => ({
				...group,
				aiEligible: !mayNamePerson(key),
				key,
				suggestion: suggest(key),
			}))
			.sort(
				(a, b) =>
					Number(Boolean(b.suggestion)) - Number(Boolean(a.suggestion)) ||
					b.purchases - a.purchases ||
					a.key.localeCompare(b.key),
			),
		rules: rules.map(({ description, id, prefix, storeName }) => ({
			description,
			id,
			prefix,
			storeName,
		})),
	};
}

/**
 * Remembers the user's answer for a description: when it starts with the store's name, for everything that does (one
 * rule per establishment, whatever branch or city follows); otherwise only for that description. A `pattern` is a beginning the user noticed. Then gives the store to its purchases that have none. Stores already
 * chosen are never replaced, and tags do not change. Without a store, the description is only no longer suggested.
 */
export async function applyStoreRule(
	userId: string,
	{ description, pattern = false, share = false, storeName }: StoreRuleDTO,
) {
	const key = pattern ? patternKey(description) : descriptionKey(description);
	if (!key || (storeName !== null && !normalizeStoreName(storeName).name))
		throw new HttpException("Informe a descrição e a loja", 400);
	if ((pattern || share) && storeName === null) throw new HttpException("Informe a loja do padrão", 400);
	if (pattern && !isUsablePattern(description))
		throw new HttpException("Padrão amplo demais: use o começo que identifica a loja", 400);
	const cards = await queryRaw<{ id: string }>(
		`SELECT c."id" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE a."userId"=$1`,
		[userId],
	);
	const namespaces: CacheNamespace[] = [
		...SYNC_NAMESPACES,
		"stores:list",
		...cards.map(card => `credit-cards:${card.id}:statements` as const),
	];
	return withWorkerCacheWrite(await affectedUsers(userId), namespaces, async () => {
		// The same lock a bank sync run takes for each record it writes.
		await lockConfiguration(userId);
		const store = storeName === null ? null : await resolveStore(userId, storeName);
		const named = !pattern && store !== null && startsWithStoreName(key, store.name);
		const prefix = pattern || named;
		const id = await saveStoreRule(
			userId,
			named ? descriptionKey(store.name) : key,
			store?.id ?? null,
			prefix,
		);
		if (!store) return { id, purchases: 0 };
		// The user's purchases do not wait for the review that extends the pattern to everybody.
		if (share) await proposeStoreEdit(userId, store.id, "PATTERN", { pattern: key });
		const byCard = new Map<string, Set<string>>();
		const rules = await listStoreRules(userId);
		for (const purchase of await syncedPurchases(userId)) {
			if (purchase.storeName || matchStoreRule(rules, descriptionKey(purchase.description))?.id !== id)
				continue;
			byCard.set(
				purchase.creditCardId,
				(byCard.get(purchase.creditCardId) ?? new Set()).add(purchase.id),
			);
		}
		let updated = 0;
		for (const [cardId, ids] of byCard) {
			const before = new Map<string, Record<string, unknown> | null>();
			for (const purchaseId of ids)
				before.set(purchaseId, await localSnapshot("PURCHASE", purchaseId, userId));
			await mutateCreditBook(userId, cardId, book => {
				for (const purchase of book.purchases)
					if (ids.has(purchase.id)) {
						purchase.storeName = store.name;
						updated++;
					}
			});
			// The store is not an edit of the purchase: the next sync must not send it to review.
			for (const [purchaseId, snapshot] of before)
				if (snapshot)
					await refreshSiblingSnapshots(
						userId,
						purchaseId,
						snapshot,
						await localSnapshot("PURCHASE", purchaseId, userId),
					);
		}
		return { id, purchases: updated };
	});
}

/** Purchases that already received the store keep it. */
export async function removeStoreRule(userId: string, id: string) {
	const removed = await deleteStoreRule(userId, id);
	if (!removed.length) throw new HttpException("Regra não encontrada", 404);
}
