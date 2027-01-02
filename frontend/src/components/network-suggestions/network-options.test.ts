import { expect, test } from "bun:test";
import { type CatalogNetwork, suggestedNetwork } from "./network-options";

const network = (id: string, known: string[], extra: Partial<CatalogNetwork> = {}): CatalogNetwork => ({
	allowedAssetCodes: [],
	allowedDestinationIds: [],
	chainId: null,
	coingeckoId: null,
	defaultAssetCodes: [],
	iconUrl: null,
	id,
	knownAssetCodes: known,
	name: id,
	nativeAssetCode: null,
	normalizedName: id,
	status: "APPROVED",
	userId: null,
	version: 1,
	...extra,
});
const networks = [
	network("bitcoin", ["BTC"], { defaultAssetCodes: ["BTC"] }),
	network("ethereum", ["ETH", "USDC"], { defaultAssetCodes: ["ETH", "USDC"] }),
	network("solana", ["SOL", "USDC"], { defaultAssetCodes: ["SOL"] }),
	network("henesys", ["NXPC"], { allowedDestinationIds: ["solana"] }),
	network("custom", []),
];
const suggest = (assetCode: string | null, value: string | null, extra = {}) =>
	suggestedNetwork(networks, { assetChanged: false, assetCode, value, ...extra });

test("an empty picker starts on the default network of the asset", () => {
	expect(suggest("BTC", null)).toBe("bitcoin");
	expect(suggest("USDC", null)).toBe("ethereum");
	expect(suggest("UNKNOWN", null)).toBeNull();
	expect(suggest(null, null)).toBeNull();
});

test("a transfer stays on the origin network when it carries the asset, and respects its destinations", () => {
	expect(suggest("USDC", null, { originNetworkId: "solana" })).toBe("solana");
	expect(suggest("USDC", null, { originNetworkId: "bitcoin" })).toBe("ethereum");
	expect(suggest("USDC", null, { originNetworkId: "henesys" })).toBeNull();
});

test("a chosen network is kept unless the asset changes to one it does not carry", () => {
	expect(suggest("BTC", "solana")).toBe("solana");
	expect(suggest("BTC", "solana", { assetChanged: true })).toBeNull();
	expect(suggest("USDC", "solana", { assetChanged: true })).toBe("solana");
	expect(suggest("BTC", "custom", { assetChanged: true })).toBe("custom");
});
