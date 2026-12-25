import { isRefundStore, refundStoreNames } from "~/modules/bank-sync/domain/refund-purchase-match";
import { queryRaw } from "~/shared/infra/sql";

/** Catalogue names of the stores holding each CNPJ, merged stores included. */
export const storesByTaxId = (taxIds: string[]) =>
	queryRaw<{ name: string; taxId: string }>(
		`SELECT t."taxId", n."normalizedName" AS "name" FROM "StoreTaxId" t JOIN "Store" n ON n."id"=t."storeId" OR n."mergedIntoId"=t."storeId" WHERE t."taxId"=ANY($1::text[])`,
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
 * For each source, the imported refunds from its store. Only refunds naming a store are restricted this way:
 * statement files name none, so theirs stay open to every purchase.
 */
export async function refundItemsByStore(
	userId: string,
	refunds: readonly { id: string; storeName: string | null }[],
	sources: readonly { id: string; itemId?: string; storeName: string | null }[],
) {
	const named = refunds.filter(refund => refund.storeName);
	if (!named.length) return new Map<string, string[]>();
	const reviewTaxIds = new Map(
		(
			await queryRaw<{ itemId: string; taxId: string }>(
				`SELECT "reviewItemId" AS "itemId", "snapshot"->>'storeTaxId' AS "taxId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "reviewItemId"=ANY($2::text[]) AND "snapshot"->>'storeTaxId' IS NOT NULL`,
				[userId, [...named, ...sources].flatMap(row => ("itemId" in row ? row.itemId! : row.id))],
			)
		).map(row => [row.itemId, row.taxId]),
	);
	const stores = await storesByTaxId(named.flatMap(refund => reviewTaxIds.get(refund.id) ?? []));
	const purchaseTaxIds = await purchaseStoreTaxIds(userId);
	const identities = named.map(refund => {
		const taxId = reviewTaxIds.get(refund.id) ?? null;
		return { id: refund.id, storeNames: refundStoreNames(refund.storeName, taxId, stores), taxId };
	});
	return new Map(
		sources.map(source => {
			const purchase = {
				storeName: source.storeName,
				taxId:
					(source.itemId ? reviewTaxIds.get(source.itemId) : purchaseTaxIds.get(source.id)) ?? null,
			};
			return [
				source.id,
				identities.filter(refund => isRefundStore(refund, purchase)).map(refund => refund.id),
			];
		}),
	);
}
