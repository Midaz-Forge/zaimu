export interface ReferenceNode {
	assetCode: string;
	/** Null resolves the asset-level quote, outside any network. */
	networkId: string | null;
}

export interface QuoteOverrideEdge {
	baseAssetCode: string | null;
	baseNetworkId: string | null;
}

export interface QuoteReferenceGraph {
	assets: ReadonlyMap<string, { baseAssetCode: string | null }>;
	/** Keyed by `networkId:assetCode`. A row without a reference or peg is a manual terminal. */
	overrides: ReadonlyMap<string, QuoteOverrideEdge>;
	/** Network versions with a market of their own (`CryptoNetworkAsset.quoteCoinId`). */
	bridged: ReadonlySet<string>;
	/** Approved networks, the scope where an asset-level rule applies. */
	networkIds: readonly string[];
}

export const overrideKey = (networkId: string, assetCode: string) => `${networkId}:${assetCode}`;

const nodeKey = (node: ReferenceNode) => `${node.assetCode}:${node.networkId ?? ""}`;

/** Next node of the effective price rule, or null when the rule is a terminal source. */
export function referenceTarget(graph: QuoteReferenceGraph, node: ReferenceNode): ReferenceNode | null {
	if (node.networkId) {
		const override = graph.overrides.get(overrideKey(node.networkId, node.assetCode));
		if (override)
			return override.baseAssetCode
				? {
						assetCode: override.baseAssetCode,
						networkId: override.baseNetworkId ?? node.networkId,
					}
				: null;
		if (graph.bridged.has(overrideKey(node.networkId, node.assetCode))) return null;
	}
	const asset = graph.assets.get(node.assetCode);
	if (!asset?.baseAssetCode) return null;
	return { assetCode: asset.baseAssetCode, networkId: node.networkId };
}

/** True when following references from any of the nodes revisits a node (a reference cycle). */
export function hasQuoteReferenceCycle(graph: QuoteReferenceGraph, nodes: readonly ReferenceNode[]) {
	return nodes.some(start => {
		const seen = new Set<string>();
		let current: ReferenceNode | null = start;
		while (current) {
			const key = nodeKey(current);
			if (seen.has(key)) return true;
			seen.add(key);
			current = referenceTarget(graph, current);
		}
		return false;
	});
}
