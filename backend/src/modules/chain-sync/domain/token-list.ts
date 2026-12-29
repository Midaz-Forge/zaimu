import { cryptoCurrencyCode } from "@zaimu/finance/crypto-assets";

export interface ListedToken {
	symbol: string;
	name: string;
}
export interface KnownAsset {
	code: string;
	name: string;
}

const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Asset a listed contract stands for, or null when it must be reviewed. The listing vouches for the contract;
 * symbol and name must then both agree with the catalog, because unrelated coins and bridged versions share symbols.
 */
export function assetOfListedToken(
	token: ListedToken,
	catalog: ReadonlyMap<string, readonly KnownAsset[]>,
): string | null {
	let code: string;
	try {
		code = cryptoCurrencyCode(token.symbol);
	} catch {
		return null;
	}
	return catalog.get(code)?.some(asset => normalize(asset.name) === normalize(token.name)) ? code : null;
}
