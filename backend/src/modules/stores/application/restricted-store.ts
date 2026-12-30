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

export interface RestrictedStore extends Record<string, unknown> {
	id: string;
	name: string;
}

/** The store a name leads to, following renames and merges; null when the catalog has none. */
export async function storeIdentity(name: string): Promise<RestrictedStore | null> {
	const [store] = await queryRaw<RestrictedStore>(
		`SELECT kept."id", kept."name" FROM "Store" named
		 JOIN "Store" kept ON kept."id"=COALESCE(named."mergedIntoId", named."id")
		 WHERE named."normalizedName"=$1`,
		[normalizeStoreName(name).normalizedName],
	);
	return store ?? null;
}

async function accountRestrictedStore(accountId: string): Promise<RestrictedStore | null> {
	const [store] = await queryRaw<RestrictedStore>(
		`SELECT kept."id", kept."name" FROM "FinancialAccount" a
		 JOIN "Store" restricted ON restricted."id"=a."restrictedStoreId"
		 JOIN "Store" kept ON kept."id"=COALESCE(restricted."mergedIntoId", restricted."id")
		 WHERE a."id"=$1`,
		[accountId],
	);
	return store ?? null;
}

async function cardRestrictedStore(cardId: string): Promise<RestrictedStore | null> {
	const [store] = await queryRaw<RestrictedStore>(
		`SELECT kept."id", kept."name" FROM "CreditCard" c
		 JOIN "Store" restricted ON restricted."id"=c."restrictedStoreId"
		 JOIN "Store" kept ON kept."id"=COALESCE(restricted."mergedIntoId", restricted."id")
		 WHERE c."id"=$1`,
		[cardId],
	);
	return store ?? null;
}

/**
 * A restricted account can only spend at its store: an expense uses the store as its establishment and refuses
 * another one, a transfer is refused, and paying an invoice needs a card restricted to the same store.
 */
export async function applyAccountRestriction(
	accountId: string | null | undefined,
	input: {
		paymentCreditCardId?: string | null;
		storeName?: string | null;
		type: string;
	},
): Promise<string | null> {
	const storeName = input.storeName ?? null;
	if (!accountId || input.type === "INCOME") return storeName;
	const restriction = await accountRestrictedStore(accountId);
	if (!restriction) return storeName;
	const message = `Esta conta só aceita gastos em ${restriction.name}`;
	if (input.type === "TRANSFER") throw new HttpException(message, 400);
	if (input.paymentCreditCardId) {
		const cardRestriction = await cardRestrictedStore(input.paymentCreditCardId);
		if (cardRestriction?.id !== restriction.id) throw new HttpException(message, 400);
		return storeName;
	}
	if (!storeName) return restriction.name;
	const store = await storeIdentity(storeName);
	if (store?.id !== restriction.id) throw new HttpException(message, 400);
	return storeName;
}
