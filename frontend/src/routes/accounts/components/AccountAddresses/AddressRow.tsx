import { LuCopy, LuTrash2 } from "react-icons/lu";
import { NetworkIcon, useNetworks } from "@/components/network-suggestions";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import { type ChainAddress, useChainSyncActions } from "@/hooks/use-chain-sync";
import { shortAddress } from "@/lib/short-address";
import { cn } from "@/lib/utils";
import { showToast } from "@/stores";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function statusText({ error, lastSyncedAt, status, supported }: ChainAddress) {
	if (!supported) return "Sem busca automática nesta rede";
	if (status === "QUEUED" || status === "RUNNING") return "Sincronizando…";
	if (status === "FAILED") return error ?? "Não foi possível sincronizar";
	return lastSyncedAt
		? `Atualizado em ${dateTime.format(new Date(lastSyncedAt))}`
		: "Aguardando sincronização";
}

export function AddressRow({ address }: { address: ChainAddress }) {
	const { remove } = useChainSyncActions();
	const network = useNetworks().data?.find(row => row.id === address.networkId);
	const name = network?.name ?? "Rede";
	const copy = () =>
		navigator.clipboard.writeText(address.address).then(
			() => showToast("Endereço copiado.", "positive"),
			() => showToast("Não foi possível copiar o endereço.", "negative"),
		);
	return (
		<li className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/8 bg-white/3 px-3.5 py-2.5">
			<NetworkIcon iconUrl={network?.iconUrl} />
			<div className="min-w-0 flex-1">
				<p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[14px]">
					<span className="font-semibold [overflow-wrap:anywhere]">{name}</span>
					<span className="text-[12.5px] text-[#a3a3b4] tabular-nums" title={address.address}>
						{shortAddress(address.address)}
					</span>
				</p>
				<p
					className={cn(
						"m-0 text-[12px] [overflow-wrap:anywhere] text-[#8b8b9e]",
						address.status === "FAILED" && address.supported && "text-[#fecdd3]",
					)}
				>
					{statusText(address)}
				</p>
			</div>
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						aria-label={`Copiar endereço de ${name}`}
						onClick={() => void copy()}
						size="icon-sm"
						variant="outline"
					>
						<LuCopy />
					</Button>
				</TooltipTrigger>
				<TooltipContent>Copiar endereço</TooltipContent>
			</Tooltip>
			<ConfirmActionButton
				aria-label={`Remover endereço de ${name}`}
				confirmation="Remover o endereço? Os lançamentos ficam."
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
