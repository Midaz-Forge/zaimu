import { unitsToDecimal } from "@zaimu/finance/asset-amount";
import { type AssetQuote, createBrapiAssetQuoteProvider } from "@zaimu/finance/asset-quote-provider";
import { cryptoAsset } from "@zaimu/finance/crypto-assets";
import {
	currencyDigits,
	isCryptoAsset,
	normalizeCurrency,
	registerAssetDecimals,
} from "@zaimu/finance/money";
import { withProviderSlot } from "~/modules/financial-history/application/provider-slots";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { queryRaw } from "~/shared/infra/sql";
import {
	type AssetQuoteStep,
	type AssetQuoteStore,
	createAssetQuoteService,
} from "../application/asset-quotes";
import { createCoinbaseAssetQuoteProvider } from "../application/coinbase-quotes";
import { currencyRateDate } from "../application/currency-exchange";
import { fraction } from "../application/decimal-fraction";
import { createDefiLlamaAssetQuoteProvider } from "../application/defillama-quotes";
import { manualAssetQuote, parityAssetQuote } from "./administered-quotes";
import { getCurrencyRate } from "./currency-exchange";

export const assetQuoteStore: AssetQuoteStore = {
	async find(date, assetCode, currency, provider) {
		const [quote] = await queryRaw<AssetQuote & Record<string, unknown>>(
			`SELECT "assetCode","quoteCurrency","price"::text AS price,to_char("date",'YYYY-MM-DD') AS date,to_char("sourceTime",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "sourceTime" FROM "AssetQuoteSnapshot" WHERE "date"=$1::date AND "assetCode"=$2 AND "quoteCurrency"=$3 AND "provider"=$4`,
			[date, assetCode, currency, provider],
		);
		return quote ?? null;
	},
	async save(quote, provider) {
		const inserted = await queryRaw(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider","createdAt") VALUES ($1,$2,$3,$4::date,$5::numeric,$6::timestamp,$7,now()) ON CONFLICT ("assetCode","quoteCurrency","date","provider") DO NOTHING RETURNING "id"`,
			[
				crypto.randomUUID(),
				quote.assetCode,
				quote.quoteCurrency,
				quote.date,
				quote.price,
				quote.sourceTime,
				provider,
			],
		);
		const stored = await this.find(quote.date, quote.assetCode, quote.quoteCurrency, provider);
		if (!stored) throw new Error("Não foi possível armazenar cotação do ativo.");
		// Dashboards cached without this quote (conversion unavailable, or an older quote) go stale for
		// every holder of the asset, which a request cannot enumerate: retire the cache.
		// Any date counts: a request that failed for an old date is cached as "unavailable" until this lands.
		if (inserted.length > 0) await appendGlobalCacheInvalidation(`asset-quote:${quote.assetCode}`);
		return stored;
	},
};

export const getAssetQuote = createAssetQuoteService({
	administered: async (date, assetCode, quoteCurrency, step) =>
		step.kind === "manual"
			? manualAssetQuote(date, assetCode, quoteCurrency, step.networkId)
			: parityAssetQuote(date, assetCode, step.currency, quoteCurrency, step.networkId),
	provider(identity) {
		if (identity.startsWith("coinbase:")) {
			const client = createCoinbaseAssetQuoteProvider();
			return {
				assetId: identity.slice(9),
				client: {
					fetchQuotes: (date, codes, currency) =>
						withProviderSlot("coinbase", 6, () => client.fetchQuotes(date, codes, currency)),
				},
			};
		}
		if (identity.startsWith("defillama:")) {
			const client = createDefiLlamaAssetQuoteProvider();
			return {
				assetId: identity.slice(10),
				client: {
					fetchQuotes: (date, ids, currency) =>
						withProviderSlot("defillama", 6, () => client.fetchQuotes(date, ids, currency)),
				},
			};
		}
		const match = /^brapi:([A-Z0-9]{2,12})$/.exec(identity);
		const token = process.env.BRAPI_TOKEN;
		if (!match || !token) return null;
		const client = createBrapiAssetQuoteProvider({ token });
		return {
			assetId: match[1],
			client: {
				fetchQuotes: (date, codes, currency) =>
					withProviderSlot("brapi", 6, () => client.fetchQuotes(date, codes, currency)),
			},
		};
	},
	async resolve(assetCode, networkId): Promise<AssetQuoteStep | null> {
		const [row] = await queryRaw<{
			assetBase: string | null;
			assetPeg: string | null;
			assetProvider: string | null;
			assetUnits: string | null;
			hasOverride: boolean;
			overrideBase: string | null;
			overrideBaseNetwork: string | null;
			overridePeg: string | null;
			overrideUnits: string | null;
			quoteCoinId: string | null;
		}>(
			// A rule of the network replaces the asset-level source; a bridged version then uses its own market.
			`SELECT asset."baseAssetCode" AS "assetBase",trim_scale(asset."baseAssetUnits")::text AS "assetUnits",
			 asset."quoteProvider" AS "assetProvider",asset."pegCurrency" AS "assetPeg",
			 override."baseAssetCode" AS "overrideBase",override."baseNetworkId" AS "overrideBaseNetwork",
			 trim_scale(override."baseAssetUnits")::text AS "overrideUnits",override."pegCurrency" AS "overridePeg",
			 override."networkId" IS NOT NULL AS "hasOverride",version."quoteCoinId" AS "quoteCoinId"
			 FROM "Asset" asset
			 LEFT JOIN "CryptoNetworkAssetQuote" override ON override."assetCode"=asset."code" AND override."networkId"=$2::text
			 LEFT JOIN "CryptoNetworkAsset" version ON version."assetCode"=asset."code" AND version."networkId"=$2::text
			 WHERE asset."code"=$1 AND asset."kind"='CRYPTO'`,
			[assetCode, networkId],
		);
		if (!row) return null;
		if (networkId && row.hasOverride) {
			if (row.overrideBase)
				return {
					assetCode: row.overrideBase,
					kind: "reference",
					networkId: row.overrideBaseNetwork ?? networkId,
					units: row.overrideUnits,
				};
			if (row.overridePeg) return { currency: row.overridePeg, kind: "parity", networkId };
			return { kind: "manual", networkId };
		}
		if (networkId && row.quoteCoinId) return { kind: "market", provider: `defillama:${row.quoteCoinId}` };
		if (row.assetBase)
			return {
				assetCode: row.assetBase,
				kind: "reference",
				networkId,
				units: row.assetUnits,
			};
		if (row.assetProvider) return { kind: "market", provider: row.assetProvider };
		if (row.assetPeg) return { currency: row.assetPeg, kind: "parity", networkId: null };
		return { kind: "manual", networkId: null };
	},
	store: assetQuoteStore,
});

/** Codes outside the static catalog may have been created by another process: learn their precision here. */
async function ensureAssetDecimals(code: string) {
	if (!isCryptoAsset(code) || cryptoAsset(code)) return;
	const [asset] = await queryRaw<{ decimals: number }>(
		`SELECT "decimals" FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO'`,
		[code],
	);
	if (asset) registerAssetDecimals(code, asset.decimals);
}

/** Network each crypto side is held on; ignored for fiat sides. */
export interface ConversionNetworks {
	from?: string | null;
	to?: string | null;
}

/**
 * Historical conversion with exact quantities and one final half-away-from-zero rounding, to the precision
 * of `precisionAsset` (the target by default).
 */
export async function convertAssetAmount(
	amount: string,
	fromInput: string,
	toInput: string,
	dateInput: string | Date,
	networks: ConversionNetworks = {},
	precisionAsset = toInput,
): Promise<string> {
	const from = normalizeCurrency(fromInput),
		to = normalizeCurrency(toInput);
	await Promise.all([ensureAssetDecimals(from), ensureAssetDecimals(to)]);
	const date = currencyRateDate(dateInput);
	if (!/^-?\d+(?:\.\d{1,18})?$/.test(amount)) throw new RangeError("Valor decimal inválido");
	const [integer, decimals = ""] = amount.replace("-", "").split(".");
	let numerator = BigInt(integer + decimals) * (amount.startsWith("-") ? -1n : 1n);
	let denominator = 10n ** BigInt(decimals.length);
	const sourceCrypto = isCryptoAsset(from),
		targetCrypto = isCryptoAsset(to);
	const sourceFiat = sourceCrypto ? "USD" : from;
	const targetFiat = targetCrypto ? "USD" : to;
	if (sourceCrypto && from !== to) {
		const price = fraction((await getAssetQuote(date, from, "USD", networks.from)).price);
		numerator *= price.units;
		denominator *= price.scale;
	}
	if (sourceFiat !== targetFiat) {
		// Legacy fiat snapshots store JSON numbers; exactness starts at their decimal representation.
		const rate = fraction(String(await getCurrencyRate(date, sourceFiat, targetFiat)));
		numerator *= rate.units;
		denominator *= rate.scale;
	}
	if (targetCrypto && from !== to) {
		const price = fraction((await getAssetQuote(date, to, "USD", networks.to)).price);
		numerator *= price.scale;
		denominator *= price.units;
	}
	numerator *= 10n ** BigInt(currencyDigits(precisionAsset));
	const negative = numerator < 0n;
	const absolute = negative ? -numerator : numerator;
	const rounded = absolute / denominator + ((absolute % denominator) * 2n >= denominator ? 1n : 0n);
	return unitsToDecimal(negative ? -rounded : rounded, precisionAsset);
}
