import type { AdminCryptoNetworkAssetQuote, NetworkQuoteSource } from "./types";

export function networkQuoteSource(rule: AdminCryptoNetworkAssetQuote): NetworkQuoteSource {
	if (rule.baseAssetCode) return "REFERENCE";
	if (rule.pegCurrency) return "PEG";
	return "MANUAL";
}

export function networkQuoteSourceLabel(
	rule: AdminCryptoNetworkAssetQuote,
	networkNames: ReadonlyMap<string, string>,
) {
	const source = networkQuoteSource(rule);
	if (source === "MANUAL") return "Cotação manual da rede";
	if (source === "PEG") return `Paridade com ${rule.pegCurrency}`;
	const baseNetwork =
		rule.baseNetworkId && rule.baseNetworkId !== rule.networkId
			? ` em ${networkNames.get(rule.baseNetworkId) ?? rule.baseNetworkId}`
			: "";
	const conversion =
		rule.baseAssetUnits && rule.baseAssetUnits !== "1"
			? ` (1 ${rule.baseAssetCode} = ${rule.baseAssetUnits} ${rule.assetCode})`
			: "";
	return `Referência de preço a ${rule.baseAssetCode}${baseNetwork}${conversion}`;
}
