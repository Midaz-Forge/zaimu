import { type AssetQuoteProvider, AssetQuoteProviderError } from "@zaimu/finance/asset-quote-provider";

export interface DefiLlamaAssetQuoteOptions {
	request?: typeof fetch;
	timeoutMs?: number;
}

/** A price observed further than this from the requested midnight does not describe that day. */
const SEARCH_WIDTH_HOURS = 12;

/** Plain decimal text with at most the 18 places a snapshot stores. */
function priceText(value: unknown) {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value >= 1e20)
		throw new AssetQuoteProviderError("Preço DefiLlama inválido");
	const text = String(value);
	const plain = /^\d+(?:\.\d{1,18})?$/.test(text) ? text : value.toFixed(18).replace(/\.?0+$/, "");
	if (!/[1-9]/.test(plain)) throw new AssetQuoteProviderError("Preço fora da precisão suportada");
	return plain;
}

/**
 * Keyless daily prices by CoinGecko coin id, used for bridged versions of an asset, which trade apart from it.
 * The price of a day is the one at its UTC midnight, the same convention as the Coinbase daily spot.
 */
export function createDefiLlamaAssetQuoteProvider({
	request = fetch,
	timeoutMs = 10_000,
}: DefiLlamaAssetQuoteOptions = {}): AssetQuoteProvider {
	return {
		async fetchQuotes(date, coinIds, quoteCurrency) {
			const midnight = Date.parse(`${date}T00:00:00Z`) / 1000;
			if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(midnight))
				throw new RangeError("Data de cotação histórica inválida");
			if (quoteCurrency !== "USD") throw new RangeError("DefiLlama exige cotação em USD");
			const ids = [...new Set(coinIds)];
			if (ids.some(id => !/^[A-Za-z0-9][\w.-]{0,69}$/.test(id)))
				throw new RangeError("Identidade DefiLlama inválida");
			if (!ids.length) return [];
			const keys = ids.map(id => `coingecko:${id}`);
			let coins: Record<string, { price?: unknown; timestamp?: unknown } | undefined>;
			try {
				const response = await request(
					`https://coins.llama.fi/prices/historical/${midnight}/${keys.join(",")}?searchWidth=${SEARCH_WIDTH_HOURS}h`,
					{ signal: AbortSignal.timeout(timeoutMs) },
				);
				if (!response.ok) {
					const retry = Number(response.headers.get("retry-after")) * 1000;
					throw new AssetQuoteProviderError(
						`DefiLlama HTTP ${response.status}`,
						Number.isFinite(retry) ? Math.max(0, retry) : 0,
					);
				}
				coins = ((await response.json()) as { coins?: typeof coins }).coins ?? {};
			} catch (error) {
				if (error instanceof AssetQuoteProviderError) throw error;
				throw new AssetQuoteProviderError("Falha no transporte ou JSON DefiLlama");
			}
			return ids.map((id, index) => {
				const coin = coins[keys[index]];
				if (
					!coin ||
					typeof coin.timestamp !== "number" ||
					Math.abs(coin.timestamp - midnight) > SEARCH_WIDTH_HOURS * 3600
				)
					throw new AssetQuoteProviderError(`Cotação indisponível para ${id}`, 0, true);
				return {
					assetCode: id,
					date,
					price: priceText(coin.price),
					quoteCurrency: "USD",
					sourceTime: `${date}T00:00:00.000Z`,
				};
			});
		},
	};
}
