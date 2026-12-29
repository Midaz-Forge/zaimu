import { expect, test } from "bun:test";
import {
	buildNetworkCatalog,
	type ChainlistChain,
	type CoinGeckoCoin,
	fetchNetworkCatalog,
	matchBridgedCoins,
	matchCoins,
	missingNativeCoins,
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
	expect(
		catalog.map(({ assets: known, chainId, name }) => ({
			chainId,
			known: known.map(({ code, native }) => ({ code, native })),
			name,
		})),
	).toEqual([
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

test("native coins the app does not offer are described once, unless their ticker is ambiguous", () => {
	const platform = (id: string, coin: string, chainId: number | null = null) => ({
		chain_identifier: chainId,
		id,
		image: null,
		name: id,
		native_coin_id: coin,
	});
	const coin = (id: string, symbol: string, name = id) => ({ id, name, platforms: {}, symbol });
	expect(
		missingNativeCoins(
			assets,
			[
				coin("nexpace", "nxpc", "Nexpace"),
				coin("zano", "zano", "Zano"),
				coin("ethereum", "eth"),
				coin("one", "dup"),
				coin("two", "dup"),
				coin("odd", "a-b"),
				coin("low", "low", "Low"),
			],
			[
				platform("henesys", "nexpace", 68414),
				platform("zano", "zano"),
				platform("base", "ethereum", 8453),
				platform("one", "one"),
				platform("two", "two"),
				platform("odd", "odd"),
				platform("low", "low", 7),
				platform("missing", "unlisted"),
			],
			[
				chain(68414, "Henesys", {
					nativeCurrency: { decimals: 18, name: "NEXPACE", symbol: "NXPC" },
				}),
				chain(7, "Low", { nativeCurrency: { decimals: 6, name: "Low", symbol: "LOW" } }),
			],
		),
	).toEqual([
		{ code: "NXPC", coinId: "nexpace", decimals: 18, name: "Nexpace" },
		{ code: "ZANO", coinId: "zano", decimals: 18, name: "Zano" },
		{ code: "LOW", coinId: "low", decimals: 6, name: "Low" },
	]);
});

test("a truncated or failed source aborts instead of wiping known assets", async () => {
	const answer = (response: () => Response) =>
		fetchNetworkCatalog(assets, (async () => response()) as unknown as typeof fetch);
	await expect(answer(() => Response.json([]))).rejects.toThrow("too little data");
	await expect(answer(() => new Response("", { status: 429 }))).rejects.toThrow("429");
});

/** The order of `platforms` matters: CoinGecko lists the main one first. */
const bridgedCoins: CoinGeckoCoin[] = [
	{
		id: "usd-coin",
		name: "USDC",
		platforms: Object.fromEntries([
			["ethereum", "0x1"],
			["base", "0x2"],
		]),
		symbol: "usdc",
	},
	{ id: "bridged-usdc", name: "Bridged USDC", platforms: { linea: "a", velas: "b" }, symbol: "usdc" },
	{ id: "linea-usdc", name: "Linea Bridged USDC (Linea)", platforms: { linea: "c" }, symbol: "usdc" },
	{ id: "base-usdc", name: "Base Bridged USDC (Base)", platforms: { base: "d" }, symbol: "usdc.e" },
	{ id: "gnosis-usdc", name: "Bridged USDC (Gnosis)", platforms: { xdai: "e" }, symbol: "usdc.e" },
	{ id: "one", name: "One Bridged USDC (Mode)", platforms: { mode: "f" }, symbol: "usdc" },
	{ id: "two", name: "Two Bridged USDC (Mode)", platforms: { mode: "g" }, symbol: "usdc" },
	{ id: "wormhole", name: "Wormhole Bridged USDC", platforms: { sui: "h" }, symbol: "usdc" },
	{ id: "unrelated", name: "USDC Farm", platforms: { blast: "i" }, symbol: "usdc" },
];

test("a bridged version is priced apart only where the asset was not issued and the version is unambiguous", () => {
	const issued = (platform: string) => platform === "ethereum" || platform === "base";
	const links = matchBridgedCoins(assets, new Map([["USDC", "usd-coin"]]), bridgedCoins, issued);
	expect(Object.fromEntries(links.map(link => [link.platform, link.coinId]))).toEqual({
		linea: "linea-usdc",
		velas: "bridged-usdc",
		xdai: "gnosis-usdc",
	});
});

test("each asset has one default network, its own even when others use it as native currency", () => {
	const platform = (id: string, native_coin_id = "") => ({
		chain_identifier: null,
		id,
		name: id,
		native_coin_id,
	});
	const catalog = buildNetworkCatalog({
		assets,
		chains: [],
		coinIds: new Map([
			["ETH", "ethereum"],
			["TON", "the-open-network"],
			["USDC", "usd-coin"],
		]),
		coins: [...bridgedCoins, ...coins.filter(coin => coin.id !== "usd-coin")],
		platforms: [
			platform("base", "ethereum"),
			platform("linea", "ethereum"),
			platform("ethereum", "ethereum"),
			platform("ton-chain", "the-open-network"),
		],
	});
	const defaults = catalog.flatMap(network =>
		network.assets.filter(asset => asset.isDefault).map(asset => [asset.code, network.name]),
	);
	expect(defaults.toSorted()).toEqual([
		["ETH", "ethereum"],
		["TON", "ton-chain"],
		["USDC", "ethereum"],
	]);
});
