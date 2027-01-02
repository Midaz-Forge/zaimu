import type { QuoteSource, StoredCryptoAsset } from "./types";

export function quoteSource(asset: StoredCryptoAsset): QuoteSource {
	if (asset.baseAssetCode) return "REFERENCE";
	if (asset.marketQuote) return "MARKET";
	return asset.pegCurrency ? "PEG" : "MANUAL";
}

export function quoteSourceLabel(asset: StoredCryptoAsset) {
	const labels = {
		MANUAL: "Cotação manual",
		MARKET: "Cotação de mercado",
		PEG: `Paridade com ${asset.pegCurrency}`,
		REFERENCE: `Referência de preço a ${asset.baseAssetCode}${
			asset.baseAssetUnits && asset.baseAssetUnits !== "1"
				? ` (1 ${asset.baseAssetCode} = ${asset.baseAssetUnits} ${asset.code})`
				: ""
		}`,
	} satisfies Record<QuoteSource, string>;
	return labels[quoteSource(asset)];
}
