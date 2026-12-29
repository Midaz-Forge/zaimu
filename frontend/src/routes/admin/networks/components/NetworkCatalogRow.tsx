import { LuPencil } from "react-icons/lu";
import { NetworkIcon } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { NetworkFormDialog } from "./NetworkFormDialog";
import type { AdminNetwork } from "./types";

function networkRules(network: AdminNetwork, networks: AdminNetwork[]) {
	const destinations = networks
		.filter(item => network.allowedDestinationIds.includes(item.id))
		.map(item => item.name);
	return [
		network.allowedAssetCodes.length
			? `Aceita apenas ${network.allowedAssetCodes.join(", ")}`
			: "Aceita qualquer ativo",
		destinations.length
			? `Transfere apenas para ${destinations.join(", ")}`
			: "Transfere para qualquer rede",
	].join(" · ");
}

export function NetworkCatalogRow({
	network,
	networks,
}: {
	network: AdminNetwork;
	networks: AdminNetwork[];
}) {
	return (
		<article className="flex min-w-0 items-center gap-3 rounded-xl border p-4">
			<NetworkIcon iconUrl={network.iconUrl} />
			<div className="min-w-0 flex-1 space-y-1">
				<h3 className="font-semibold break-words">{network.name}</h3>
				<p className="text-muted-foreground text-sm break-words">
					{network.chainId ? `Chain ID ${network.chainId} · ` : ""}
					{networkRules(network, networks)}
				</p>
			</div>
			<ActionGroup>
				<NetworkFormDialog
					network={network}
					networks={networks}
					trigger={
						<Button aria-label={`Editar ${network.name}`} size="icon-sm" variant="outline">
							<LuPencil />
						</Button>
					}
				/>
			</ActionGroup>
		</article>
	);
}
