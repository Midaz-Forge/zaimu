import type { GetCryptoNetworksResponse } from "@/lib/api";

export type CatalogNetwork = GetCryptoNetworksResponse[number];

/**
 * Network the picker should hold, given its current one. An empty picker starts on the origin network when that
 * network carries the asset, then on the asset's default. After the asset changes, a network that is known to
 * carry other assets but not this one is cleared, so BTC never stays on Solana.
 */
export function suggestedNetwork(
	networks: readonly CatalogNetwork[],
	{
		assetChanged,
		assetCode,
		originNetworkId,
		value,
	}: {
		assetChanged: boolean;
		assetCode?: string | null;
		originNetworkId?: string | null;
		value: string | null;
	},
) {
	if (!assetCode) return value;
	const find = (id?: string | null) => networks.find(network => network.id === id);
	const carries = (network?: CatalogNetwork) =>
		network?.knownAssetCodes.includes(assetCode) || network?.allowedAssetCodes.includes(assetCode);
	if (value) {
		const current = find(value);
		return assetChanged && current?.knownAssetCodes.length && !carries(current) ? null : value;
	}
	const candidate = carries(find(originNetworkId))
		? originNetworkId
		: networks.find(network => network.defaultAssetCodes?.includes(assetCode))?.id;
	const selectable = networkOptions(networks, { assetCode, originNetworkId });
	return selectable.find(option => option.value === candidate)?.value ?? null;
}

/**
 * Selectable networks, the ones known to carry the asset first. What the catalog knows is incomplete, so it only
 * groups; a network is left out solely by an admin restriction. The current value is always kept.
 */
export function networkOptions(
	networks: readonly CatalogNetwork[],
	{
		assetCode,
		originNetworkId,
		value,
	}: { assetCode?: string | null; originNetworkId?: string | null; value?: string | null },
) {
	const destinations = networks.find(network => network.id === originNetworkId)?.allowedDestinationIds;
	const accepts = ({ allowedAssetCodes, id }: CatalogNetwork) =>
		id === value ||
		((!assetCode || !allowedAssetCodes.length || allowedAssetCodes.includes(assetCode)) &&
			(!destinations?.length || id === originNetworkId || destinations.includes(id)));
	const known: CatalogNetwork[] = [];
	const others: CatalogNetwork[] = [];
	for (const network of networks) {
		if ((network.status !== "APPROVED" && network.status !== "PENDING") || !accepts(network)) continue;
		const carries =
			assetCode &&
			(network.knownAssetCodes.includes(assetCode) || network.allowedAssetCodes.includes(assetCode));
		(carries ? known : others).push(network);
	}
	const toOption = (network: CatalogNetwork, group?: string) => ({
		group,
		iconUrl: network.iconUrl,
		keywords: network.chainId ? [network.chainId] : undefined,
		label: network.status === "PENDING" ? `${network.name} (pendente)` : network.name,
		value: network.id,
	});
	return [
		...known.map(network => toOption(network, `Redes conhecidas para ${assetCode}`)),
		...others.map(network => toOption(network, known.length ? "Outras redes" : undefined)),
	];
}
