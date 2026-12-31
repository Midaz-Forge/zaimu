import type { ListedToken } from "../domain/token-list";

const url = "https://api.coingecko.com/api/v3/coins/list?include_platform=true";
const ttlMs = 24 * 3_600_000;
const retryMs = 5 * 60_000;

interface Listing {
	symbol?: unknown;
	name?: unknown;
	platforms?: Record<string, unknown> | null;
}
type Platforms = Map<string, Map<string, ListedToken>>;
let cached: { expiresAt: number; platforms: Promise<Platforms> } | undefined;

export function indexListings(listings: readonly Listing[]): Platforms {
	const platforms: Platforms = new Map();
	for (const { name, platforms: contracts, symbol } of listings) {
		if (typeof name !== "string" || typeof symbol !== "string" || !contracts) continue;
		for (const [platform, contract] of Object.entries(contracts)) {
			if (!platform || typeof contract !== "string" || !contract) continue;
			const tokens = platforms.get(platform) ?? new Map<string, ListedToken>();
			tokens.set(contract, { name, symbol });
			platforms.set(platform, tokens);
		}
	}
	return platforms;
}

async function download() {
	const response = await fetch(url, {
		headers: { "user-agent": "zaimu" },
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) throw new Error(`Token list unavailable (${response.status})`);
	return indexListings((await response.json()) as Listing[]);
}

/** Contracts CoinGecko lists on a platform. One download serves every network for a day. */
export async function loadTokenList(platform: string): Promise<ReadonlyMap<string, ListedToken>> {
	if (!cached || cached.expiresAt <= Date.now()) {
		const entry = { expiresAt: Date.now() + ttlMs, platforms: download() };
		entry.platforms.catch(() => {
			entry.expiresAt = Date.now() + retryMs;
		});
		cached = entry;
	}
	return (await cached.platforms).get(platform) ?? new Map();
}
