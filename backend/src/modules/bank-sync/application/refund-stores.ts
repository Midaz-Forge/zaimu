import { isRefundStore, refundStoreIdentity } from "~/modules/bank-sync/domain/refund-purchase-match";
import { queryRaw } from "~/shared/infra/sql";

/** Catalogue names of the stores holding each CNPJ, merged stores included. */
export const storesByTaxId = (taxIds: string[]) =>
	queryRaw<{ name: string; storeId: string; taxId: string }>(
		`SELECT t."taxId", t."storeId", n."normalizedName" AS "name" FROM "StoreTaxId" t JOIN "Store" n ON n."id"=t."storeId" OR n."mergedIntoId"=t."storeId" WHERE t."taxId"=ANY($1::text[])`,
		[taxIds],
	);

/** CNPJ the bank reported for each synced purchase. */
export const purchaseStoreTaxIds = async (userId: string) =>
	new Map(
		(
			await queryRaw<{ purchaseId: string; taxId: string }>(
				`SELECT DISTINCT ON ("localId") "localId" AS "purchaseId", "snapshot"->>'storeTaxId' AS "taxId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "localKind"='PURCHASE' AND "state"='APPLIED' AND "snapshot"->>'storeTaxId' IS NOT NULL ORDER BY "localId", "updatedAt" DESC`,
				[userId],
			)
		).map(row => [row.purchaseId, row.taxId]),
	);

/**
 * For each source, the imported refunds that may be of it. A refund is restricted to its store when the review or
 * the bank record behind it tells one, even if the item was left without a store because its CNPJ is shared.
 * Statement files tell none, so theirs stay open to every purchase; `named` lists the refunds that do tell it.
 */
export async function matchRefundStores(
	userId: string,
	refunds: readonly { editedFields?: unknown; id: string; storeName: string | null }[],
	sources: readonly { id: string; itemId?: string; storeName: string | null }[],
) {
	if (!refunds.length) return { itemsBySource: new Map<string, string[]>(), named: new Set<string>() };
	const itemIds = [...refunds.map(row => row.id), ...sources.flatMap(row => row.itemId ?? [])];
	const records = new Map(
		(
			await queryRaw<{ itemId: string; storeName: string | null; taxId: string | null }>(
				`SELECT "reviewItemId" AS "itemId", "snapshot"->>'storeName' AS "storeName", "snapshot"->>'storeTaxId' AS "taxId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "reviewItemId"=ANY($2::text[]) ORDER BY ("snapshot"->>'operation'='REFUND'), "id"`,
				[userId, itemIds],
			)
		).map(row => [row.itemId, row]),
	);
	const stores = await storesByTaxId(refunds.flatMap(refund => records.get(refund.id)?.taxId ?? []));
	const purchaseTaxIds = await purchaseStoreTaxIds(userId);
	const identities = refunds.map(refund => {
		// A store the user cleared on purpose is not brought back from the bank.
		const cleared =
			!refund.storeName && ((refund.editedFields as string[] | null) ?? []).includes("storeName");
		const record = cleared ? undefined : records.get(refund.id);
		return {
			id: refund.id,
			...refundStoreIdentity(
				refund.storeName ?? record?.storeName ?? null,
				record?.taxId ?? null,
				stores,
			),
		};
	});
	const tellsStore = (refund: (typeof identities)[number]) =>
		Boolean(refund.taxId || refund.storeNames.size);
	const itemsBySource = new Map(
		sources.map(source => {
			const purchase = {
				storeName: source.storeName,
				taxId:
					(source.itemId ? records.get(source.itemId)?.taxId : purchaseTaxIds.get(source.id)) ??
					null,
			};
			return [
				source.id,
				identities
					.filter(refund => !tellsStore(refund) || isRefundStore(refund, purchase))
					.map(refund => refund.id),
			];
		}),
	);
	return { itemsBySource, named: new Set(identities.filter(tellsStore).map(refund => refund.id)) };
}

/** Refunds of the card that a bank record already settled on: another bank record is another credit. */
export const bankHeldRefunds = async (userId: string) =>
	new Set(
		(
			await queryRaw<{ id: string }>(
				`SELECT "localId" AS "id" FROM "BankSyncRecord" WHERE "userId"=$1 AND "localKind"='REFUND' AND "state"='APPLIED' AND "localId" IS NOT NULL`,
				[userId],
			)
		).map(row => row.id),
	);
