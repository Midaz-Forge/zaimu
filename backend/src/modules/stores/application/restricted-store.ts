import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

/** A store-restricted card (e.g. iFood "Peça Agora, Pague Depois") points at a store of the global catalog. */
export async function assertCatalogStore(storeId: string) {
	const [store] = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "Store" WHERE "id"=$1 AND "mergedIntoId" IS NULL`,
		[storeId],
	);
	if (!store) throw new HttpException("Loja não encontrada", 404);
}

/**
 * Manual purchases on a store-restricted card use the card's store; another store is refused. Imported
 * statement purchases carry bank-provided names and are not checked here. Returns the name to store.
 */
export async function resolveRestrictedStoreName(
	cardId: string,
	storeName: string | null | undefined,
): Promise<string | null> {
	const [restriction] = await queryRaw<{ id: string; name: string }>(
		`SELECT s."id", s."name" FROM "CreditCard" c JOIN "Store" s ON s.id=c."restrictedStoreId" WHERE c.id=$1`,
		[cardId],
	);
	if (!restriction) return storeName ?? null;
	const requested = storeName ? normalizeStoreName(storeName).normalizedName : "";
	if (requested) {
		// An older name of the store (renamed or merged since) is still the store.
		const [store] = await queryRaw<{ id: string }>(
			`SELECT COALESCE("mergedIntoId","id") AS "id" FROM "Store" WHERE "normalizedName"=$1`,
			[requested],
		);
		if (store?.id !== restriction.id)
			throw new HttpException(`Este cartão só aceita compras em ${restriction.name}`, 400);
	}
	return restriction.name;
}
