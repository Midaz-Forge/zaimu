import { LuLink, LuPlus } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { type ChainDuplicate, useChainSyncActions } from "@/hooks/use-chain-sync";
import { formatAssetAmount } from "@/lib/format-currency";

const day = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

export function DuplicateReviewRow({ row }: { row: ChainDuplicate }) {
	const { resolve } = useChainSyncActions();
	return (
		<div className="grid gap-3 rounded-2xl border border-white/8 bg-white/3 p-3.5 text-[13px]">
			<dl className="m-0 grid gap-1.5 [&_dd]:m-0 [&_dt]:text-[12px] [&_dt]:text-[#8b8b9e]">
				<div>
					<dt>Na rede</dt>
					<dd>
						{row.direction === "IN" ? "Entrada" : "Saída"} de{" "}
						{formatAssetAmount(row.amount, row.assetCode)} em{" "}
						{day.format(new Date(row.occurredAt))}
					</dd>
				</div>
				<div>
					<dt>Seu lançamento</dt>
					<dd className="[overflow-wrap:anywhere]">
						{row.entryDescription ?? "Sem descrição"}:{" "}
						{formatAssetAmount(row.entryAmount, row.assetCode)} em{" "}
						{row.entryDate.split("-").reverse().join("/")}
					</dd>
				</div>
			</dl>
			<ActionGroup>
				<Button
					disabled={resolve.isPending}
					onClick={() => resolve.mutate({ action: "POST", id: row.id })}
					variant="outline"
				>
					<LuPlus /> São diferentes
				</Button>
				<Button
					disabled={resolve.isPending}
					onClick={() => resolve.mutate({ action: "LINK", id: row.id })}
				>
					<LuLink /> É a mesma
				</Button>
			</ActionGroup>
		</div>
	);
}
