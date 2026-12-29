import { expect, test } from "bun:test";
import { findExplorer } from ".";

const find = (coingeckoId: string | null, chainId: string | null = null) =>
	findExplorer({ chainId, coingeckoId, id: "network" })?.id ?? null;

test("each network finds its source, and the others none", () => {
	expect(find("ethereum", "1")).toBe("evm");
	expect(["ordinals", "solana", "tron", "stellar"].map(id => find(id))).toEqual([
		"mempool-space",
		"solana-rpc",
		"trongrid",
		"horizon",
	]);
	expect(find("cardano")).toBeNull();
	expect(find(null)).toBeNull();
});
