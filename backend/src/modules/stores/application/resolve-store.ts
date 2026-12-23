import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { queryRaw } from "~/shared/infra/sql";

export interface CatalogStore extends Record<string, unknown> {
	id: string;
	name: string;
	userId: string | null;
}

/** The global store with this name; a renamed or merged name leads to the store that replaced it. */
const findStore = async (normalizedName: string) => {
	const [store] = await queryRaw<CatalogStore>(
		`SELECT kept."id", kept."name", kept."userId" FROM "Store" named
		 JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id") WHERE named."normalizedName"=$1`,
		[normalizedName],
	);
	return store ?? null;
};

/** Finds the global store by name or adds it, without review; `userId` only records who added it. */
export async function resolveStore(userId: string, input: string): Promise<CatalogStore | null> {
	const { name, normalizedName } = normalizeStoreName(input);
	if (!name) return null;
	const existing = await findStore(normalizedName);
	if (existing) return existing;
	const [created] = await queryRaw<CatalogStore>(
		`INSERT INTO "Store" ("id","userId","name","normalizedName") VALUES ($1,$2,$3,$4)
		 ON CONFLICT ("normalizedName") DO NOTHING RETURNING "id","name","userId"`,
		[crypto.randomUUID(), userId, name, normalizedName],
	);
	// Someone else added the same name in the meantime.
	return created ?? findStore(normalizedName);
}
