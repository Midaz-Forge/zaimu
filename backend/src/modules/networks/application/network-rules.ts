import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

/**
 * Only the lists an admin filled in restrict a network: an empty list accepts everything, and the assets the
 * catalog sync knows about never block anyone. Records that already exist stay valid when a rule appears later.
 */
export async function assertNetworkAcceptsHolding(accountId: string, assetCode: string, networkId: string) {
	const [blocked] = await queryRaw<{ allowedAssetCodes: string[]; name: string }>(
		`SELECT "name","allowedAssetCodes" FROM "CryptoNetwork" WHERE "id"=$1 AND cardinality("allowedAssetCodes")>0 AND NOT ($2::text=ANY("allowedAssetCodes"::text[]))
		 AND NOT EXISTS (SELECT 1 FROM "CryptoAccountHolding" WHERE "financialAccountId"=$3 AND "assetCode"=$2 AND "networkId"=$1)`,
		[networkId, assetCode.toUpperCase(), accountId],
	);
	if (blocked)
		throw new HttpException(
			`A rede ${blocked.name} aceita apenas ${blocked.allowedAssetCodes.join(", ")}`,
			400,
		);
}

/** `transactionId` is the transaction being edited: keeping its route is always accepted. */
export async function assertNetworkRoute(originId: string, destinationId: string, transactionId?: string) {
	if (originId === destinationId) return;
	const [blocked] = await queryRaw<{ destinations: string; name: string }>(
		`SELECT origin."name",(SELECT string_agg(target."name",', ' ORDER BY target."name") FROM "CryptoNetwork" target WHERE target."id"=ANY(origin."allowedDestinationIds")) AS "destinations"
		 FROM "CryptoNetwork" origin WHERE origin."id"=$1 AND cardinality(origin."allowedDestinationIds")>0 AND NOT ($2::text=ANY(origin."allowedDestinationIds"::text[]))
		 AND NOT EXISTS (SELECT 1 FROM "Transaction" WHERE "id"=$3 AND "originNetworkId"=$1 AND "destinationNetworkId"=$2)`,
		[originId, destinationId, transactionId ?? null],
	);
	if (blocked)
		throw new HttpException(`A rede ${blocked.name} só transfere para ${blocked.destinations}`, 400);
}
