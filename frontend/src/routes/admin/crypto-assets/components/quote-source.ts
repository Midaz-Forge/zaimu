import type { AdminCryptoAsset, QuoteSource } from "./types";

export function quoteSource(asset: AdminCryptoAsset): QuoteSource {
	if (asset.baseAssetCode) return "ALIAS";
	if (asset.marketQuote) return "MARKET";
	return asset.pegCurrency ? "PEG" : "MANUAL";
}

export function quoteSourceLabel(asset: AdminCryptoAsset) {
	const labels = {
		ALIAS: `Alias de ${asset.baseAssetCode}${
			asset.baseAssetUnits && asset.baseAssetUnits !== "1"
				? ` (1 ${asset.baseAssetCode} = ${asset.baseAssetUnits} ${asset.code})`
				: ""
		}`,
		MANUAL: "Cotação manual",
		MARKET: "Cotação de mercado",
		PEG: `Paridade com ${asset.pegCurrency}`,
	} satisfies Record<QuoteSource, string>;
	return labels[quoteSource(asset)];
}
