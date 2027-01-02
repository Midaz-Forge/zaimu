import { useId, useState } from "react";
import { LuChevronDown, LuChevronUp, LuCopy, LuPlus, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { useChainSyncActions } from "@/hooks/use-chain-sync";
import { shortAddress } from "@/lib/short-address";
import { showToast } from "@/stores";
import { AddAddressForm } from "./AddAddressForm";
import { AddressRow } from "./AddressRow";
import type { AddressGroup } from "./group-addresses";

/** One address and every network that syncs it; removing the entry removes all of them. */
export function AddressGroupRow({ accountId, group }: { accountId: string; group: AddressGroup }) {
	const { removeAll } = useChainSyncActions();
	const [adding, setAdding] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const contentId = useId();
	const summary = shortAddress(group.address);
	const copy = () =>
		navigator.clipboard.writeText(group.address).then(
			() => showToast("Endereço copiado.", "positive"),
			() => showToast("Não foi possível copiar o endereço.", "negative"),
		);
	const toggleAdding = () => {
		setAdding(value => !value);
		setExpanded(true);
	};
	return (
		<li className="grid gap-2 rounded-2xl border border-white/8 p-2.5">
			<div className="flex min-w-0 items-center gap-2">
				<Button
					aria-controls={contentId}
					aria-expanded={expanded}
					aria-label={`${expanded ? "Minimizar" : "Expandir"} ${summary}`}
					onClick={() => setExpanded(value => !value)}
					size="icon-sm"
					type="button"
					variant="outline"
				>
					{expanded ? <LuChevronUp /> : <LuChevronDown />}
				</Button>
				<div className="min-w-0 flex-1">
					<p className="m-0 truncate text-[14px] font-semibold tabular-nums" title={group.address}>
						{summary}
					</p>
					<p aria-live="polite" className="m-0 text-[12px] text-[#8b8b9e]">
						{group.rows.length === 1 ? "1 rede" : `${group.rows.length} redes`}
					</p>
				</div>
				<Button
					aria-label="Copiar endereço"
					onClick={() => void copy()}
					size="icon-sm"
					variant="outline"
				>
					<LuCopy />
				</Button>
				<Button
					aria-label="Adicionar rede"
					aria-pressed={adding}
					onClick={toggleAdding}
					size="icon-sm"
					variant="outline"
				>
					<LuPlus />
				</Button>
				<ConfirmActionButton
					aria-label="Remover endereço"
					confirmation="Remover o endereço e todas as redes? Os lançamentos ficam."
					disabled={removeAll.isPending}
					onConfirm={() => removeAll.mutate(group.rows.map(row => row.id))}
					size="icon-sm"
					variant="outline"
				>
					<LuTrash2 />
				</ConfirmActionButton>
			</div>
			<div className="grid gap-2" hidden={!expanded} id={contentId}>
				<ul className="m-0 grid list-none gap-1.5 p-0">
					{group.rows.map(row => (
						<AddressRow address={row} key={row.id} />
					))}
				</ul>
				{adding && (
					<AddAddressForm
						accountId={accountId}
						address={group.address}
						linkedNetworkIds={group.rows.map(row => row.networkId)}
						onCancel={() => setAdding(false)}
						onSaved={() => setAdding(false)}
						submitLabel="Adicionar"
					/>
				)}
			</div>
		</li>
	);
}
