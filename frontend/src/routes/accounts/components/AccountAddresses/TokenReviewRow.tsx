import { useState } from "react";
import { LuBan, LuCheck, LuPlus } from "react-icons/lu";
import { CurrencySelect } from "@/components/currency/CurrencySelect";
import { NetworkName } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { type ChainToken, useChainSyncActions } from "@/hooks/use-chain-sync";
import { shortAddress } from "@/lib/short-address";
import { TokenCreateDialog } from "./TokenCreateDialog";

export function TokenReviewRow({ token }: { token: ChainToken }) {
	const { decide } = useChainSyncActions();
	const [assetCode, setAssetCode] = useState("");
	const [creating, setCreating] = useState(false);
	const { contract, networkId } = token;
	return (
		<div className="grid gap-3 rounded-2xl border border-white/8 bg-white/3 p-3.5">
			<div className="min-w-0 text-[13px]">
				<p className="m-0 font-semibold [overflow-wrap:anywhere]">
					{token.symbol}
					{token.name && token.name !== token.symbol && ` · ${token.name}`}
				</p>
				<p className="m-0 text-[12px] text-[#8b8b9e]">
					<NetworkName networkId={networkId} />
					{contract && <span title={contract}> · {shortAddress(contract)}</span>} · {token.count}{" "}
					{token.count === 1 ? "movimentação" : "movimentações"}
				</p>
			</div>
			<CurrencySelect
				assetKind="crypto"
				label="Este token é"
				onValueChange={setAssetCode}
				value={assetCode}
			/>
			<ActionGroup>
				<Button disabled={decide.isPending} onClick={() => setCreating(true)} variant="outline">
					<LuPlus /> Criar criptomoeda
				</Button>
				{!token.ignored && (
					<Button
						disabled={decide.isPending}
						onClick={() => decide.mutate({ assetCode: null, contract, networkId })}
						variant="outline"
					>
						<LuBan /> Ignorar
					</Button>
				)}
				<Button
					disabled={decide.isPending || !assetCode}
					onClick={() => decide.mutate({ assetCode, contract, networkId })}
				>
					<LuCheck /> Lançar
				</Button>
			</ActionGroup>
			<TokenCreateDialog
				onOpenChange={setCreating}
				onSubmit={async body => {
					await decide.mutateAsync({ contract, networkId, newAsset: body });
				}}
				open={creating}
				token={token}
			/>
		</div>
	);
}
