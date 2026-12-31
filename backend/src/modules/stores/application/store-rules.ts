import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";
import type { PatternPosition } from "../../../../../shared/pattern-position";
import {
	descriptionKey,
	marketplaceName,
	matchesStorePattern,
	type StorePattern,
	systemPatterns,
} from "../domain/description-key";
import { resolveStore } from "./resolve-store";

export interface StoreRule extends Record<string, unknown> {
	description: string;
	id: string;
	/** Where the description matches: exact only its own description, the other positions cover more. */
	position: PatternPosition;
	storeName: string | null;
}

/** A renamed or merged store keeps its rules: they lead to the store that replaced it. */
const ruleSql = `SELECT r."id", r."description", r."position", kept."name" AS "storeName" FROM "StoreRule" r
	LEFT JOIN "Store" named ON named."id"=r."storeId"
	LEFT JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id")`;

export const listStoreRules = (userId: string) =>
	queryRaw<StoreRule>(`${ruleSql} WHERE r."userId"=$1 ORDER BY r."description" COLLATE "C"`, [userId]);

/** An exact rule wins; otherwise the longest pattern that matches at its position. */
export const matchStoreRule = (rules: readonly StoreRule[], key: string) =>
	rules.find(
		rule => matchesStorePattern(key, rule.description, rule.position) && rule.position === "EXACT",
	) ??
	rules
		.filter(rule => matchesStorePattern(key, rule.description, rule.position))
		.sort((a, b) => b.description.length - a.description.length)[0];

/** Patterns that lead everybody to a store, approved by an administrator. */
export const listStorePatterns = () =>
	queryRaw<StorePattern>(
		`SELECT p."pattern", p."position", kept."name" AS "storeName" FROM "StorePattern" p JOIN "Store" named ON named."id"=p."storeId"
		 JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id") ORDER BY length(p."pattern") DESC, p."pattern"`,
	);

/** The store everybody's descriptions lead to: the longest approved pattern, else a built-in marketplace. */
export const sharedStoreName = (patterns: readonly StorePattern[], key: string) =>
	patterns.find(({ pattern, position }) => matchesStorePattern(key, pattern, position))?.storeName ??
	marketplaceName(key);

/** The store a card description leads to: the user's rule, else what holds for everybody. */
export async function storeNameForDescription(userId: string, description: string) {
	const key = descriptionKey(description);
	const rule = matchStoreRule(
		await queryRaw<StoreRule>(
			`${ruleSql} WHERE r."userId"=$1 AND (r."description"=$2 OR r."position"<>'EXACT')`,
			[userId, key],
		),
		key,
	);
	// An ignored description has a rule without a store: the marketplace must not fill it again.
	if (rule) return rule.storeName;
	const shared = sharedStoreName(await listStorePatterns(), key);
	return shared ? ((await resolveStore(userId, shared))?.name ?? null) : null;
}

export async function saveStoreRule(
	userId: string,
	key: string,
	storeId: string | null,
	position: PatternPosition,
) {
	const [rule] = await queryRaw<{ id: string }>(
		`INSERT INTO "StoreRule" ("id","userId","description","storeId","position") VALUES ($1,$2,$3,$4,$5)
		 ON CONFLICT ("userId","description") DO UPDATE SET "storeId"=EXCLUDED."storeId","position"=EXCLUDED."position","updatedAt"=now() RETURNING "id"`,
		[crypto.randomUUID(), userId, key, storeId, position],
	);
	return rule.id;
}

export const deleteStoreRule = (userId: string, id: string) =>
	queryRaw<{ id: string }>(`DELETE FROM "StoreRule" WHERE "id"=$1 AND "userId"=$2 RETURNING "id"`, [
		id,
		userId,
	]);

/** Every pattern that holds for all users: the approved ones, which an administrator can remove, and the built-in ones. */
export async function listSharedPatterns() {
	const approved = (await listStorePatterns()).map(row => ({ ...row, system: false }));
	const replaced = new Set(approved.map(row => row.pattern));
	return [
		...approved,
		...systemPatterns.filter(row => !replaced.has(row.pattern)).map(row => ({ ...row, system: true })),
	].sort((a, b) => a.pattern.localeCompare(b.pattern));
}

/** Purchases that already received the store, and the users' own rules, stay. */
export async function removeStorePattern(pattern: string) {
	const removed = await queryRaw(`DELETE FROM "StorePattern" WHERE "pattern"=$1 RETURNING "pattern"`, [
		pattern,
	]);
	if (!removed.length) throw new HttpException("Regra não encontrada", 404);
}
