import { cryptoAssets } from "@zaimu/finance/crypto-assets";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { fetchNetworkCatalog, type SourceCatalog, type SourceNetwork } from "./network-catalog-sources";

const SYNC_INTERVAL_HOURS = 24;
const RETRY_MS = 3_600_000;
/**
 * Restrictions no source publishes, by chain id. Applied only when the network is first created, so what an
 * admin changes afterwards is never overwritten.
 */
const initialRules: Record<string, { assetCodes: string[]; destinationChainIds: string[] }> = {
	// Henesys (MapleStory Universe) is an Avalanche L1 that moves NXPC and its in-game NESO, transferring out only to Avalanche.
	"68414": { assetCodes: ["NXPC", "NESO"], destinationChainIds: ["43114"] },
};
/**
 * Tokens no catalog source publishes, by chain id: stored as aliases and listed among the network's assets on
 * every sync. An asset an administrator already stored under the same code is kept.
 */
const extraAssets: Record<string, { baseAssetCode: string; code: string; decimals: number; name: string }[]> =
	{
		// NESO is Henesys' in-game currency; it converts to NXPC there, which bridges to Avalanche.
		"68414": [{ baseAssetCode: "NXPC", code: "NESO", decimals: 18, name: "NextMeso" }],
	};

interface StoredNetwork extends Record<string, unknown> {
	chainId: string | null;
	coingeckoId: string | null;
	id: string;
	normalizedName: string;
}

/** `Asset.quoteProvider` holds 40 characters; a coin with a longer id is left to manual quotes. */
const MAX_PROVIDER = 40;
/** A catalog stored before the sync created native coins has none of them, so it counts as outdated. */
const freshSql = `SELECT 1 FROM "CryptoNetwork" WHERE "syncedAt">now()-interval '${SYNC_INTERVAL_HOURS} hours' AND EXISTS (SELECT 1 FROM "Asset" WHERE "quoteProvider" LIKE 'defillama:%') LIMIT 1`;

/** Pairs every source network with the stored one it describes, or with a new id. */
export function matchNetworks(stored: readonly StoredNetwork[], source: readonly SourceNetwork[]) {
	const byCoingecko = new Map(stored.filter(row => row.coingeckoId).map(row => [row.coingeckoId, row]));
	const byChain = new Map(stored.filter(row => row.chainId).map(row => [row.chainId, row]));
	const byName = new Map(stored.map(row => [row.normalizedName, row]));
	const taken = new Set<string>();
	const matches: { created: boolean; id: string; network: SourceNetwork }[] = [];
	for (const network of source) {
		const named = byName.get(network.normalizedName);
		const row =
			(network.coingeckoId ? byCoingecko.get(network.coingeckoId) : undefined) ??
			(network.chainId ? byChain.get(network.chainId) : undefined) ??
			(network.coingeckoId && named && !named.coingeckoId && !named.chainId ? named : undefined);
		if (row) {
			if (taken.has(row.id)) continue;
			taken.add(row.id);
			const chainOwner = network.chainId ? byChain.get(network.chainId) : undefined;
			matches.push({
				created: false,
				id: row.id,
				network: chainOwner && chainOwner.id !== row.id ? { ...network, chainId: null } : network,
			});
		} else if (!named) matches.push({ created: true, id: crypto.randomUUID(), network });
	}
	return matches;
}

/** Stores the catalog in one transaction. Names, status and admin rules of existing networks are kept. */
export async function storeNetworkCatalog({ coins, networks }: SourceCatalog, { force = false } = {}) {
	return withRawTransaction(async query => {
		await query(`SELECT pg_advisory_xact_lock(hashtextextended('crypto-network-catalog',0))`);
		if (!force && (await query(freshSql)).length) return null;
		const stored = await query<StoredNetwork>(
			`SELECT "id","chainId","coingeckoId","normalizedName" FROM "CryptoNetwork" WHERE "status"='APPROVED' FOR UPDATE`,
		);
		const matches = matchNetworks(stored, networks);
		const idByChain = new Map<string | null, string>(
			[...stored, ...matches.map(({ id, network }) => ({ chainId: network.chainId, id }))]
				.filter(row => row.chainId)
				.map(row => [row.chainId, row.id]),
		);
		const rows = matches.map(({ created, id, network }) => {
			const rules = created && network.chainId ? initialRules[network.chainId] : undefined;
			return {
				allowedAssetCodes: rules?.assetCodes ?? [],
				allowedDestinationIds: (rules?.destinationChainIds ?? []).flatMap(
					chainId => idByChain.get(chainId) ?? [],
				),
				chainId: network.chainId,
				coingeckoId: network.coingeckoId,
				created,
				iconUrl: network.iconUrl,
				id,
				name: network.name,
				normalizedName: network.normalizedName,
			};
		});
		const recordset = `jsonb_to_recordset($1::jsonb) AS source("id" text,"name" text,"normalizedName" text,"chainId" text,"coingeckoId" text,"iconUrl" text,"created" boolean,"allowedAssetCodes" text[],"allowedDestinationIds" text[])`;
		const payload = JSON.stringify(rows);
		await query(
			`UPDATE "CryptoNetwork" network SET "chainId"=COALESCE(source."chainId",network."chainId"),"coingeckoId"=COALESCE(source."coingeckoId",network."coingeckoId"),"iconUrl"=COALESCE(source."iconUrl",network."iconUrl"),"syncedAt"=now() FROM ${recordset} WHERE network."id"=source."id" AND NOT source."created"`,
			[payload],
		);
		await query(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status","chainId","coingeckoId","iconUrl","allowedAssetCodes","allowedDestinationIds","syncedAt","updatedAt")
			 SELECT "id","name","normalizedName",'APPROVED',"chainId","coingeckoId","iconUrl","allowedAssetCodes","allowedDestinationIds",now(),now() FROM ${recordset} WHERE "created"`,
			[payload],
		);
		const links = JSON.stringify(
			matches.flatMap(({ id, network }) => [
				...network.assets.map(({ code, ...asset }) => ({ ...asset, assetCode: code, networkId: id })),
				...(network.chainId ? (extraAssets[network.chainId] ?? []) : []).map(({ code }) => ({
					assetCode: code,
					isDefault: false,
					native: false,
					networkId: id,
					quoteCoinId: null,
				})),
			]),
		);
		const linkset = `jsonb_to_recordset($1::jsonb) AS source("networkId" text,"assetCode" text,"native" boolean,"isDefault" boolean,"quoteCoinId" text)`;
		await query(
			`DELETE FROM "CryptoNetworkAsset" known WHERE known."networkId"=ANY($2::text[]) AND NOT EXISTS (SELECT 1 FROM ${linkset} WHERE source."networkId"=known."networkId" AND source."assetCode"=known."assetCode")`,
			[links, matches.map(match => match.id)],
		);
		// Networks outside the sources keep their assets, but an asset has a single default network.
		await query(
			`UPDATE "CryptoNetworkAsset" known SET "isDefault"=false WHERE known."isDefault" AND EXISTS (SELECT 1 FROM ${linkset} WHERE source."isDefault" AND source."assetCode"=known."assetCode" AND source."networkId"<>known."networkId")`,
			[links],
		);
		const repriced = await query<{ quoteCoinId: string | null }>(
			`WITH previous AS (SELECT * FROM "CryptoNetworkAsset"), stored AS (
			 INSERT INTO "CryptoNetworkAsset" ("networkId","assetCode","native","isDefault","quoteCoinId") SELECT "networkId","assetCode","native","isDefault","quoteCoinId" FROM ${linkset}
			 ON CONFLICT ("networkId","assetCode") DO UPDATE SET "native"=EXCLUDED."native","isDefault"=EXCLUDED."isDefault","quoteCoinId"=EXCLUDED."quoteCoinId"
			 WHERE ("CryptoNetworkAsset"."native","CryptoNetworkAsset"."isDefault","CryptoNetworkAsset"."quoteCoinId") IS DISTINCT FROM (EXCLUDED."native",EXCLUDED."isDefault",EXCLUDED."quoteCoinId")
			 RETURNING "networkId","assetCode","quoteCoinId")
			 SELECT stored."quoteCoinId" FROM stored LEFT JOIN previous USING ("networkId","assetCode") WHERE stored."quoteCoinId" IS DISTINCT FROM previous."quoteCoinId"`,
			[links],
		);
		// Totals cached with the previous price source are stale for every holder.
		if (repriced.length) await appendGlobalCacheInvalidation("crypto-network-quotes");
		// Whatever an admin stored under the same code wins.
		const assets = await query(
			`INSERT INTO "Asset" ("code","kind","name","decimals","quoteProvider") SELECT "code",'CRYPTO',"name","decimals","quoteProvider" FROM jsonb_to_recordset($1::jsonb) AS source("code" text,"name" text,"decimals" int,"quoteProvider" text) ON CONFLICT ("code") DO NOTHING RETURNING "code"`,
			[
				JSON.stringify(
					coins.map(({ code, coinId, decimals, name }) => {
						const provider = `defillama:${coinId}`;
						return {
							code,
							decimals,
							name,
							quoteProvider: provider.length <= MAX_PROVIDER ? provider : null,
						};
					}),
				),
			],
		);
		const curated = await query(
			`INSERT INTO "Asset" ("code","kind","name","decimals","baseAssetCode")
			 SELECT source."code",'CRYPTO',source."name",source."decimals",source."baseAssetCode"
			 FROM jsonb_to_recordset($1::jsonb) AS source("code" text,"name" text,"decimals" int,"baseAssetCode" text)
			 WHERE EXISTS (SELECT 1 FROM "Asset" base WHERE base."code"=source."baseAssetCode")
			 ON CONFLICT ("code") DO NOTHING RETURNING "code"`,
			[JSON.stringify(Object.values(extraAssets).flat())],
		);
		const created = matches.filter(match => match.created).length;
		return { assets: assets.length + curated.length, created, updated: matches.length - created };
	});
}

let pending: Promise<void> | undefined;
let nextAttempt = 0;
/** Called on every worker tick; reaches the sources once a day across replicas and backs off after a failure. */
export function syncNetworkCatalog(request: typeof fetch = fetch): Promise<void> {
	if (pending) return pending;
	if (Date.now() < nextAttempt) return Promise.resolve();
	nextAttempt = Date.now() + RETRY_MS;
	pending = (async () => {
		if ((await queryRaw(freshSql)).length) return;
		const result = await storeNetworkCatalog(await fetchNetworkCatalog(cryptoAssets, request));
		if (result) console.log("Crypto network catalog synced", result);
	})().finally(() => {
		pending = undefined;
	});
	return pending;
}
