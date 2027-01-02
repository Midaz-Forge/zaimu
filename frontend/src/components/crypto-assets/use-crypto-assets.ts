import { useQuery } from "@tanstack/react-query";
import { cryptoAssets } from "@zaimu/finance/crypto-assets";
import { getCryptoAssets } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import type { StoredCryptoAsset } from "./types";

/** Bundled catalog overlaid with the stored assets, which carry renames, price references and new codes. */
function mergeCatalog(stored: StoredCryptoAsset[]): StoredCryptoAsset[] {
	const merged = new Map<string, StoredCryptoAsset>(
		cryptoAssets.map(({ code, digits, name }) => [
			code,
			{
				baseAssetCode: null,
				baseAssetUnits: null,
				code,
				decimals: digits,
				marketQuote: true,
				name,
				pegCurrency: null,
			},
		]),
	);
	for (const asset of stored) merged.set(asset.code, asset);
	return [...merged.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function useCryptoAssets() {
	const userId = useAuthStore(state => state.user?.id);
	return useQuery({
		queryFn: () => getCryptoAssets({}).then(result => result.data),
		queryKey: ["admin-crypto-assets", userId],
		select: mergeCatalog,
	});
}
