import { LuTrash2 } from "react-icons/lu";
import { NetworkIcon, useNetworks } from "@/components/network-suggestions";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { type ChainAddress, useChainSyncActions } from "@/hooks/use-chain-sync";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function statusText({ error, lastSyncedAt, status, supported }: ChainAddress) {
	if (!supported) return "Sem busca automática nesta rede";
	if (status === "QUEUED" || status === "RUNNING") return "Sincronizando…";
	if (status === "FAILED") return error ?? "Não foi possível sincronizar";
	return lastSyncedAt
		? `Atualizado em ${dateTime.format(new Date(lastSyncedAt))}`
		: "Aguardando sincronização";
}

/** One network of a grouped address: its icon, name, sync state and removal. */
export function AddressRow({ address }: { address: ChainAddress }) {
	const { remove } = useChainSyncActions();
	const network = useNetworks().data?.find(row => row.id === address.networkId);
	const name = network?.name ?? "Rede";
	return (
		<li className="flex min-w-0 items-center gap-2.5 rounded-xl bg-white/3 px-2.5 py-2">
			<NetworkIcon iconUrl={network?.iconUrl} />
			<div className="min-w-0 flex-1">
				<p className="m-0 text-[13px] font-medium">{name}</p>
				<p
					className={cn(
						"m-0 text-[12px] [overflow-wrap:anywhere] text-[#8b8b9e]",
						address.status === "FAILED" && address.supported && "text-[#fecdd3]",
					)}
				>
					{statusText(address)}
				</p>
			</div>
			<ConfirmActionButton
				aria-label={`Remover endereço de ${name}`}
				confirmation="Remover esta rede? Os lançamentos ficam."
				disabled={remove.isPending}
				onConfirm={() => remove.mutate(address.id)}
				size="icon-sm"
				variant="outline"
			>
				<LuTrash2 />
			</ConfirmActionButton>
		</li>
	);
}
