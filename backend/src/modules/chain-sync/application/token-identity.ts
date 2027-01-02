import { cryptoAssets } from "@zaimu/finance/crypto-assets";
import { queryRaw } from "~/shared/infra/sql";
import type { ChainNetwork } from "../domain/explorer";
import { NATIVE_CONTRACT } from "../domain/records";
import { assetOfListedToken, type KnownAsset, type ListedToken } from "../domain/token-list";
import { loadTokenList } from "../infra/token-list";

export interface TokenIdentity {
	/** Asset code, null when the user ignored the token, undefined when nobody vouches for it. */
	resolve(contract: string | null): string | null | undefined;
}

async function assetCatalog(userId: string) {
	const catalog = new Map<string, KnownAsset[]>();
	const add = (asset: KnownAsset) =>
		catalog.set(asset.code, [...(catalog.get(asset.code) ?? []), { code: asset.code, name: asset.name }]);
	for (const asset of cryptoAssets) add(asset);
	for (const asset of await queryRaw<KnownAsset & Record<string, unknown>>(
		`SELECT "code","name" FROM "Asset" WHERE "kind"='CRYPTO' AND ("status"='APPROVED' OR "userId"=$1)`,
		[userId],
	))
		add(asset);
	return catalog;
}

/** The network's own coin: what the user said it is, or what the catalog knows. */
export async function nativeAssetOf(userId: string, networkId: string) {
	const [row] = await queryRaw<{ assetCode: string | null }>(
		`SELECT CASE WHEN decision."contract" IS NOT NULL THEN decision."assetCode" ELSE native."assetCode" END AS "assetCode"
		 FROM (SELECT 1) one LEFT JOIN "CryptoTokenDecision" decision ON decision."userId"=$1 AND decision."networkId"=$2 AND decision."contract"=$3
		 LEFT JOIN "CryptoNetworkAsset" native ON native."networkId"=$2 AND native."native" LIMIT 1`,
		[userId, networkId, NATIVE_CONTRACT],
	);
	return row?.assetCode ?? null;
}

/** The user's decision wins; then the network's own coin and the verified contract list. */
export async function tokenIdentity(
	userId: string,
	network: ChainNetwork,
	listTokens: (platform: string) => Promise<ReadonlyMap<string, ListedToken>> = loadTokenList,
): Promise<TokenIdentity> {
	const [decisions, [rules], catalog, listed] = await Promise.all([
		queryRaw<{ assetCode: string | null; contract: string }>(
			`SELECT "contract","assetCode" FROM "CryptoTokenDecision" WHERE "userId"=$1 AND "networkId"=$2`,
			[userId, network.id],
		),
		queryRaw<{ allowed: string[]; native: string | null }>(
			`SELECT "allowedAssetCodes"::text[] AS "allowed",(SELECT "assetCode" FROM "CryptoNetworkAsset" WHERE "networkId"=$1 AND "native" LIMIT 1) AS "native" FROM "CryptoNetwork" WHERE "id"=$1`,
			[network.id],
		),
		assetCatalog(userId),
		// Without the list every token waits for review: the sync still records what it saw.
		network.coingeckoId
			? listTokens(network.coingeckoId).catch(() => new Map<string, ListedToken>())
			: new Map<string, ListedToken>(),
	]);
	const decided = new Map(decisions.map(row => [row.contract, row.assetCode]));
	const identify = (contract: string | null) => {
		const key = contract ?? NATIVE_CONTRACT;
		if (decided.has(key)) return decided.get(key) ?? null;
		if (!contract) return rules?.native ?? undefined;
		const token = listed.get(contract) ?? listed.get(contract.toLowerCase());
		return token ? (assetOfListedToken(token, catalog) ?? undefined) : undefined;
	};
	return {
		resolve(contract) {
			const assetCode = identify(contract);
			// An asset the network's admin does not accept waits for review instead of failing the whole read.
			return assetCode && rules?.allowed.length && !rules.allowed.includes(assetCode)
				? undefined
				: assetCode;
		},
	};
}
