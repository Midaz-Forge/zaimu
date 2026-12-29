import { type CryptoAsset, cryptoCurrencyCode } from "@zaimu/finance/crypto-assets";
import { normalizeFinancialInstitutionName } from "~/modules/accounts/domain/normalize-financial-institution-name";

export interface CoinGeckoPlatform {
	chain_identifier: number | null;
	id: string;
	image?: { small?: string | null } | null;
	name: string;
	native_coin_id?: string | null;
}
export interface CoinGeckoCoin {
	id: string;
	name: string;
	platforms: Record<string, string>;
	symbol: string;
}
export interface ChainlistChain {
	chain: string;
	chainId: number;
	explorers?: unknown[];
	faucets: string[];
	icon?: string;
	name: string;
	nativeCurrency: { decimals?: number; name: string; symbol: string };
	redFlags?: string[];
	rpc: string[];
	shortName: string;
	status?: string;
	title?: string;
}
type CatalogAsset = Pick<CryptoAsset, "code" | "name" | "symbol">;
/** Native coin of a network that the app does not offer yet. */
export interface SourceCoin {
	code: string;
	coinId: string;
	decimals: number;
	name: string;
}
export interface SourceCatalog {
	coins: SourceCoin[];
	networks: SourceNetwork[];
}
export interface SourceNetworkAsset {
	code: string;
	/** Network suggested first for the asset; at most one per asset. */
	isDefault: boolean;
	native: boolean;
	/** CoinGecko coin that prices the asset here when it is a bridged version with its own market. */
	quoteCoinId: string | null;
}
export interface SourceNetwork {
	assets: SourceNetworkAsset[];
	chainId: string | null;
	coingeckoId: string | null;
	iconUrl: string | null;
	name: string;
	normalizedName: string;
}

const COINGECKO = "https://api.coingecko.com/api/v3";
const CHAINLIST = "https://chainid.network/chains.json";
/** `symbols` accepts at most 50 entries per request. */
const MARKET_SYMBOLS = 50;
/** Assets whose name and symbol do not lead to their coin. */
const coinOverrides: Record<string, string> = { TON: "the-open-network" };
/** Networks of assets that several networks use as native currency, or that were issued on their own network. */
const homePlatforms: Record<string, string> = {
	ADA: "cardano",
	ARB: "arbitrum-one",
	BNB: "binance-smart-chain",
	BTC: "ordinals",
	ETH: "ethereum",
	OP: "optimistic-ethereum",
	SOL: "solana",
	XRP: "xrp",
};
/** `AssetQuoteSnapshot.provider` holds the id with its provider prefix. */
const MAX_COIN_ID = 70;
const testNetwork =
	/test|dev ?net|sepolia|goerli|holesky|hoodi|rinkeby|ropsten|kovan|staging|sandbox|stagenet|\blocal|\b(alpha|beta)\b/i;

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

function groupBy<T>(items: readonly T[], key: (item: T) => string) {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const group = groups.get(key(item));
		if (group) group.push(item);
		else groups.set(key(item), [item]);
	}
	return groups;
}

/** Tickers are not unique: a coin is matched by name, then by being the only one with the ticker. */
export function matchCoins(assets: readonly CatalogAsset[], coins: readonly CoinGeckoCoin[]) {
	const ids = new Set(coins.map(coin => coin.id));
	const bySymbol = groupBy(coins, coin => coin.symbol.toUpperCase());
	const byName = groupBy(coins, coin => compact(coin.name));
	const matched = new Map<string, string>();
	const ambiguous: CatalogAsset[] = [];
	for (const asset of assets) {
		const override = coinOverrides[asset.code];
		if (override && ids.has(override)) {
			matched.set(asset.code, override);
			continue;
		}
		const sameSymbol = bySymbol.get(asset.symbol.toUpperCase()) ?? [];
		const candidates = sameSymbol.length ? sameSymbol : (byName.get(compact(asset.name)) ?? []);
		const named = candidates.filter(coin => compact(coin.name) === compact(asset.name));
		const [only] = named.length === 1 ? named : candidates.length === 1 ? candidates : [];
		if (only) matched.set(asset.code, only.id);
		else if (sameSymbol.length) ambiguous.push(asset);
	}
	return { ambiguous, matched };
}

/**
 * Bridged versions are separate coins with their own price: "Polygon Bridged USDC" is not USDC. One is linked
 * only where the asset itself was not issued, and never when a network has several candidates. Wormhole tokens
 * are skipped: they coexist with the version people actually hold (Polygon, BNB Chain).
 */
export function matchBridgedCoins(
	assets: readonly CatalogAsset[],
	coinIds: ReadonlyMap<string, string>,
	coins: readonly CoinGeckoCoin[],
	issued: (platform: string, code: string) => boolean,
) {
	const bridged = groupBy(
		coins.filter(
			coin =>
				/\bbridged\b/i.test(coin.name) &&
				!/wormhole/i.test(coin.name) &&
				coin.id.length <= MAX_COIN_ID,
		),
		coin => coin.symbol.toUpperCase().replace(/\.E$/, ""),
	);
	const links: { code: string; coinId: string; platform: string }[] = [];
	for (const asset of assets) {
		if (!coinIds.has(asset.code)) continue;
		const byPlatform = new Map<string, CoinGeckoCoin[]>();
		for (const coin of bridged.get(asset.symbol.toUpperCase()) ?? [])
			for (const platform of Object.keys(coin.platforms)) {
				if (issued(platform, asset.code)) continue;
				byPlatform.set(platform, [...(byPlatform.get(platform) ?? []), coin]);
			}
		for (const [platform, candidates] of byPlatform) {
			// Generic entries such as "Bridged USDC" span many networks; the one made for the network wins.
			const own = candidates.filter(coin => Object.keys(coin.platforms).length === 1);
			const [only] = own.length === 1 ? own : candidates.length === 1 ? candidates : [];
			if (only) links.push({ code: asset.code, coinId: only.id, platform });
		}
	}
	return links;
}

/** Own network first, then the only one where it is native, then the platform CoinGecko lists first. */
function defaultPlatforms(
	coinIds: ReadonlyMap<string, string>,
	coins: readonly CoinGeckoCoin[],
	platforms: readonly CoinGeckoPlatform[],
) {
	const natives = groupBy(platforms, platform => platform.native_coin_id ?? "");
	const known = new Set(platforms.map(platform => platform.id));
	const coinsById = new Map(coins.map(coin => [coin.id, coin]));
	const defaults = new Map<string, string>();
	for (const [code, coinId] of coinIds) {
		const native = natives.get(coinId) ?? [];
		const platform =
			homePlatforms[code] ??
			(native.length === 1
				? native[0].id
				: Object.keys(coinsById.get(coinId)?.platforms ?? {}).find(id => known.has(id)));
		if (platform) defaults.set(code, platform);
	}
	return defaults;
}

/**
 * Native coins missing from the app's catalog, so the assets of a network can be recorded on it. Only CoinGecko
 * identities count: anyone can register a Chainlist chain with any currency. A ticker shared by the native coins
 * of different networks is skipped, because an asset code must never change meaning.
 */
export function missingNativeCoins(
	assets: readonly CatalogAsset[],
	coins: readonly CoinGeckoCoin[],
	platforms: readonly CoinGeckoPlatform[],
	chains: readonly ChainlistChain[],
): SourceCoin[] {
	const offered = new Set(assets.map(asset => asset.code));
	const coinsById = new Map(coins.map(coin => [coin.id, coin]));
	const chainsById = new Map(chains.map(chain => [chain.chainId, chain.nativeCurrency]));
	const found = new Map<string, SourceCoin>();
	for (const platform of platforms) {
		const coin = coinsById.get(platform.native_coin_id ?? "");
		const name = coin?.name.trim();
		if (!coin || !name || name.length > 100 || !/^[a-z0-9]{1,12}$/i.test(coin.symbol)) continue;
		const code = cryptoCurrencyCode(coin.symbol);
		if (offered.has(code) || code.length > 12) continue;
		const currency = platform.chain_identifier ? chainsById.get(platform.chain_identifier) : undefined;
		const published =
			currency?.symbol.toUpperCase() === coin.symbol.toUpperCase() ? currency.decimals : 18;
		// 18 is the most the ledger keeps, so an unknown precision never refuses a real amount.
		const decimals = Number.isInteger(published) && published! >= 0 && published! <= 18 ? published! : 18;
		const previous = found.get(coin.id);
		found.set(coin.id, {
			code,
			coinId: coin.id,
			decimals: Math.max(decimals, previous?.decimals ?? 0),
			name,
		});
	}
	const byCode = groupBy([...found.values()], coin => coin.code);
	return [...byCode.values()].flatMap(group => (group.length === 1 ? group : []));
}

function usableChain(chain: ChainlistChain) {
	return (
		chain.status !== "deprecated" &&
		chain.status !== "incubating" &&
		!chain.redFlags?.length &&
		!chain.faucets.length &&
		chain.rpc.length > 0 &&
		Boolean(chain.explorers?.length && chain.icon) &&
		!testNetwork.test([chain.name, chain.title, chain.chain, chain.shortName].join(" "))
	);
}

/** CoinGecko names the networks and their tokens; Chainlist adds the active EVM networks it does not list. */
export function buildNetworkCatalog(input: {
	assets: readonly CatalogAsset[];
	chains: readonly ChainlistChain[];
	/** Asset code to CoinGecko coin id. */
	coinIds: ReadonlyMap<string, string>;
	coins: readonly CoinGeckoCoin[];
	platforms: readonly CoinGeckoPlatform[];
}): SourceNetwork[] {
	const codesByCoin = groupBy([...input.coinIds], ([, coinId]) => coinId);
	const assetsByPlatform = new Map<string, Map<string, boolean>>();
	const link = (platform: string, coinId: string, native: boolean) => {
		for (const [code] of codesByCoin.get(coinId) ?? []) {
			const known = assetsByPlatform.get(platform) ?? new Map<string, boolean>();
			known.set(code, native || (known.get(code) ?? false));
			assetsByPlatform.set(platform, known);
		}
	};
	for (const coin of input.coins)
		for (const platform of Object.keys(coin.platforms)) link(platform, coin.id, false);
	for (const platform of input.platforms)
		if (platform.native_coin_id) link(platform.id, platform.native_coin_id, true);

	const bridgedByPlatform = groupBy(
		matchBridgedCoins(input.assets, input.coinIds, input.coins, (platform, code) =>
			Boolean(assetsByPlatform.get(platform)?.has(code)),
		),
		link => link.platform,
	);
	const defaults = defaultPlatforms(input.coinIds, input.coins, input.platforms);

	const networks: SourceNetwork[] = [];
	const names = new Set<string>();
	const chainIds = new Set<string>();
	const add = (network: Omit<SourceNetwork, "normalizedName">) => {
		const normalized = normalizeFinancialInstitutionName(network.name);
		if (!normalized.name || normalized.name.length > 100 || names.has(normalized.normalizedName))
			return false;
		names.add(normalized.normalizedName);
		if (network.chainId) chainIds.add(network.chainId);
		networks.push({ ...network, ...normalized });
		return true;
	};
	for (const platform of input.platforms) {
		const chainId = platform.chain_identifier ? String(platform.chain_identifier) : null;
		const icon = platform.image?.small;
		const network = {
			assets: [
				...[...(assetsByPlatform.get(platform.id) ?? [])].map(([code, native]) => ({
					code,
					isDefault: defaults.get(code) === platform.id,
					native,
					quoteCoinId: null,
				})),
				...(bridgedByPlatform.get(platform.id) ?? []).map(({ code, coinId }) => ({
					code,
					isDefault: false,
					native: false,
					quoteCoinId: coinId,
				})),
			],
			chainId: chainId && !chainIds.has(chainId) ? chainId : null,
			coingeckoId: platform.id,
			iconUrl: icon?.startsWith("https://") && icon.length <= 500 ? icon : null,
			// The Bitcoin platform is published under the id "ordinals" but already carries the right name.
			name: platform.name,
		};
		if (!add(network)) add({ ...network, name: `${platform.name} (${chainId ?? platform.id})` });
	}
	const assetsBySymbol = groupBy(input.assets, asset => asset.symbol.toUpperCase());
	for (const chain of input.chains) {
		const chainId = String(chain.chainId);
		if (chainIds.has(chainId) || !usableChain(chain)) continue;
		const symbol = chain.nativeCurrency.symbol.toUpperCase();
		// Anyone can register a chain with a known ticker, so other than ETH the currency name has to agree.
		const native = assetsBySymbol
			.get(symbol)
			?.find(asset => symbol === "ETH" || compact(asset.name) === compact(chain.nativeCurrency.name));
		add({
			assets: native ? [{ code: native.code, isDefault: false, native: true, quoteCoinId: null }] : [],
			chainId,
			coingeckoId: null,
			iconUrl: null,
			name: chain.name.replace(/\s+mainnet$/i, ""),
		});
	}
	return networks;
}

async function getList<T>(request: typeof fetch, url: string, minimum: number): Promise<T[]> {
	const response = await request(url, {
		headers: { accept: "application/json" },
		signal: AbortSignal.timeout(60_000),
	});
	if (!response.ok)
		throw new Error(`Network catalog source answered ${response.status}: ${new URL(url).host}`);
	const body = await response.json();
	// A truncated answer would drop known assets from every network.
	if (!Array.isArray(body) || body.length < minimum)
		throw new Error(`Network catalog source returned too little data: ${new URL(url).host}`);
	return body as T[];
}

export async function fetchNetworkCatalog(
	assets: readonly CatalogAsset[],
	request: typeof fetch = fetch,
): Promise<SourceCatalog> {
	const [platforms, coins, chains] = await Promise.all([
		getList<CoinGeckoPlatform>(request, `${COINGECKO}/asset_platforms`, 100),
		getList<CoinGeckoCoin>(request, `${COINGECKO}/coins/list?include_platform=true`, 1000),
		getList<ChainlistChain>(request, CHAINLIST, 500),
	]);
	const { ambiguous, matched } = matchCoins(assets, coins);
	for (let start = 0; start < ambiguous.length; start += MARKET_SYMBOLS) {
		const page = ambiguous.slice(start, start + MARKET_SYMBOLS);
		const query = new URLSearchParams({
			include_tokens: "top",
			per_page: "250",
			symbols: page.map(asset => asset.symbol.toLowerCase()).join(","),
			vs_currency: "usd",
		});
		const markets = await getList<{ id: string; symbol: string }>(
			request,
			`${COINGECKO}/coins/markets?${query}`,
			0,
		);
		// Answers come by market cap: the first coin of a ticker is the largest one.
		for (const asset of page) {
			const top = markets.find(coin => coin.symbol.toUpperCase() === asset.symbol.toUpperCase());
			if (top) matched.set(asset.code, top.id);
		}
	}
	const missing = missingNativeCoins(assets, coins, platforms, chains);
	for (const coin of missing) matched.set(coin.code, coin.coinId);
	const networks = buildNetworkCatalog({
		assets: [...assets, ...missing.map(({ code, name }) => ({ code, name, symbol: code }))],
		chains,
		coinIds: matched,
		coins,
		platforms,
	});
	return { coins: missing, networks };
}
