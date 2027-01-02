import { expect, test } from "bun:test";
import { hasQuoteReferenceCycle, type QuoteReferenceGraph, referenceTarget } from "./quote-reference-graph";

const graph = (overrides: Partial<QuoteReferenceGraph> = {}): QuoteReferenceGraph => ({
	assets: new Map([
		["A", { baseAssetCode: null }],
		["B", { baseAssetCode: null }],
		["C", { baseAssetCode: null }],
	]),
	bridged: new Set(),
	networkIds: ["main"],
	overrides: new Map(),
	...overrides,
});

test("a network reference to the same asset on another network ends at that network's quote", () => {
	const g = graph({
		overrides: new Map([
			["evm:NXPC", { baseAssetCode: "NXPC", baseNetworkId: "avalanche" }],
			["avalanche:NXPC", { baseAssetCode: null, baseNetworkId: null }],
		]),
	});
	expect(referenceTarget(g, { assetCode: "NXPC", networkId: "evm" })).toEqual({
		assetCode: "NXPC",
		networkId: "avalanche",
	});
	expect(referenceTarget(g, { assetCode: "NXPC", networkId: "avalanche" })).toBeNull();
	expect(hasQuoteReferenceCycle(g, [{ assetCode: "NXPC", networkId: "evm" }])).toBe(false);
});

test("a chain across networks is allowed and a return to its origin is a cycle", () => {
	const g = graph({
		assets: new Map([
			["NESO", { baseAssetCode: null }],
			["NXPC", { baseAssetCode: null }],
		]),
		overrides: new Map([
			["henesys:NESO", { baseAssetCode: "NXPC", baseNetworkId: "henesys" }],
			["henesys:NXPC", { baseAssetCode: "NXPC", baseNetworkId: "avalanche" }],
			["avalanche:NXPC", { baseAssetCode: "NESO", baseNetworkId: "henesys" }],
		]),
	});
	expect(hasQuoteReferenceCycle(g, [{ assetCode: "NESO", networkId: "henesys" }])).toBe(true);
});

test("an asset-level rule follows the network and a bridged market stops the chain", () => {
	const g = graph({
		assets: new Map([
			["NESO", { baseAssetCode: "NXPC" }],
			["NXPC", { baseAssetCode: null }],
		]),
		bridged: new Set(["main:NXPC"]),
		overrides: new Map([["main:NXPC", { baseAssetCode: "NESO", baseNetworkId: null }]]),
	});
	expect(referenceTarget(g, { assetCode: "NESO", networkId: "main" })).toEqual({
		assetCode: "NXPC",
		networkId: "main",
	});
	expect(referenceTarget(g, { assetCode: "NXPC", networkId: "main" })).toEqual({
		assetCode: "NESO",
		networkId: "main",
	});
	const withoutOverride = graph({
		assets: g.assets,
		bridged: new Set(["main:NXPC"]),
		overrides: new Map(),
	});
	expect(referenceTarget(withoutOverride, { assetCode: "NXPC", networkId: "main" })).toBeNull();
});
