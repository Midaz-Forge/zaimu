import { queryRaw } from "~/shared/infra/sql";
import type { VisibleNetwork } from "./visible-network";

export type NetworkCatalogRow = VisibleNetwork & {
	/** Admin restriction: empty accepts every asset. */
	allowedAssetCodes: string[];
	/** Admin restriction on transfers leaving the network: empty reaches any network. */
	allowedDestinationIds: string[];
	chainId: string | null;
	coingeckoId: string | null;
	/** Assets that start on this network when the user has not chosen one. */
	defaultAssetCodes: string[];
	iconUrl: string | null;
	/** Assets published as existing on the network; a suggestion, never a limit. */
	knownAssetCodes: string[];
	nativeAssetCode: string | null;
	userId: string | null;
};

/** Approved networks plus the viewer's own suggestions; admins see every network. */
export function listNetworkCatalog(userId: string, admin = false) {
	return queryRaw<NetworkCatalogRow>(
		`SELECT network."id",network."name",network."normalizedName",network."status",network."version",network."userId",network."chainId",network."coingeckoId",network."iconUrl",network."allowedAssetCodes",network."allowedDestinationIds",
		 COALESCE(known."codes",'{}') AS "knownAssetCodes",COALESCE(known."defaults",'{}') AS "defaultAssetCodes",known."native" AS "nativeAssetCode"
		 FROM "CryptoNetwork" network
		 LEFT JOIN (SELECT "networkId",array_agg("assetCode"::text ORDER BY "assetCode") AS "codes",array_agg("assetCode"::text ORDER BY "assetCode") FILTER (WHERE "isDefault") AS "defaults",MIN("assetCode") FILTER (WHERE "native") AS "native" FROM "CryptoNetworkAsset" GROUP BY "networkId") known ON known."networkId"=network."id"
		 WHERE network."status"='APPROVED' OR ($2 AND network."status"<>'MERGED') OR (network."userId"=$1 AND network."status" IN ('PENDING','REJECTED_PRIVATE'))
		 ORDER BY network."normalizedName",network."id"`,
		[userId, admin],
	);
}
