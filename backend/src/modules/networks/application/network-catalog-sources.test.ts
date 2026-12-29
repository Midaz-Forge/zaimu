import { expect, test } from "bun:test";
import {
	buildNetworkCatalog,
	type ChainlistChain,
	type CoinGeckoCoin,
	fetchNetworkCatalog,
	matchCoins,
} from "./network-catalog-sources";

const assets = [
	{ code: "ETH", name: "Ethereum", symbol: "ETH" },
	{ code: "USDC", name: "USDC", symbol: "USDC" },
	{ code: "TON", name: "Toncoin", symbol: "TON" },
	{ code: "WIF", name: "dogwifhat", symbol: "WIF" },
];
const coins: CoinGeckoCoin[] = [
	{ id: "ethereum", name: "Ethereum", platforms: {}, symbol: "eth" },
	{ id: "bridged-eth", name: "Bridged Ether", platforms: { aleo: "x" }, symbol: "eth" },
	{ id: "usd-coin", name: "USDC", platforms: { base: "0x1", solana: "abc" }, symbol: "usdc" },
	{ id: "tokamak-network", name: "Tokamak Network", platforms: {}, symbol: "ton" },
	{ id: "the-open-network", name: "Gram", platforms: {}, symbol: "gram" },
	{ id: "wif-1", name: "Wif one", platforms: {}, symbol: "wif" },
	{ id: "wif-2", name: "Wif two", platforms: { solana: "z" }, symbol: "wif" },
];
const platforms = [
	{
		chain_identifier: 8453,
		id: "base",
		image: { small: "https://img.test/base.png" },
		name: "Base",
		native_coin_id: "ethereum",
	},
	{
		chain_identifier: null,
		id: "solana",
		image: { small: null },
		name: "Solana",
		native_coin_id: "solana",
	},
	{ chain_identifier: 1339, id: "elysium", image: null, name: "Elysium", native_coin_id: "" },
	{ chain_identifier: 99901, id: "elysium-kinetiq", image: null, name: "Elysium", native_coin_id: "" },
];
const chain = (chainId: number, name: string, extra: Partial<ChainlistChain> = {}): ChainlistChain => ({
	chain: name,
	chainId,
	explorers: [{}],
	faucets: [],
	icon: "icon",
	name,
	nativeCurrency: { name: "Ether", symbol: "ETH" },
	rpc: ["https://rpc.test"],
	shortName: name,
	...extra,
});

test("tickers shared by several coins resolve by name, and stay ambiguous otherwise", () => {
	const { ambiguous, matched } = matchCoins(assets, coins);
	expect(Object.fromEntries(matched)).toEqual({
		ETH: "ethereum",
		TON: "the-open-network",
		USDC: "usd-coin",
	});
	expect(ambiguous.map(asset => asset.code)).toEqual(["WIF"]);
});

test("networks carry their native and token assets, and Chainlist adds only active EVM networks", () => {
	const catalog = buildNetworkCatalog({
		assets,
		chains: [
			chain(8453, "Base"),
			chain(500, "Camino Mainnet"),
			chain(501, "Camino Testnet"),
			chain(502, "Old", { status: "deprecated" }),
			chain(503, "Reused", { redFlags: ["reusedChainId"] }),
			chain(504, "Solana"),
			chain(505, "Impostor", { nativeCurrency: { name: "Fake", symbol: "USDC" } }),
		],
		coinIds: matchCoins(assets, coins).matched,
		coins,
		platforms,
	});
	expect(catalog.map(({ assets: known, chainId, name }) => ({ chainId, known, name }))).toEqual([
		{
			chainId: "8453",
			known: [
				{ code: "USDC", native: false },
				{ code: "ETH", native: true },
			],
			name: "Base",
		},
		{ chainId: null, known: [{ code: "USDC", native: false }], name: "Solana" },
		{ chainId: "1339", known: [], name: "Elysium" },
		{ chainId: "99901", known: [], name: "Elysium (99901)" },
		{ chainId: "500", known: [{ code: "ETH", native: true }], name: "Camino" },
		{ chainId: "505", known: [], name: "Impostor" },
	]);
	expect(catalog[0]?.iconUrl).toBe("https://img.test/base.png");
});

test("a truncated or failed source aborts instead of wiping known assets", async () => {
	const answer = (response: () => Response) =>
		fetchNetworkCatalog(assets, (async () => response()) as unknown as typeof fetch);
	await expect(answer(() => Response.json([]))).rejects.toThrow("too little data");
	await expect(answer(() => new Response("", { status: 429 }))).rejects.toThrow("429");
});
