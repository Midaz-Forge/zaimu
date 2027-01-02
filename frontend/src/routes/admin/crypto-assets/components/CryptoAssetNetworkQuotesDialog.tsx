import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { LuChartLine, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import type { StoredCryptoAsset } from "@/components/crypto-assets";
import { NetworkIcon } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";
import { Skeleton } from "@/components/ui/Skeleton";
import {
	deleteCryptoAssetsByCodeNetworkQuotesByNetworkId,
	getCryptoAssetsByCodeNetworkQuotes,
} from "@/lib/api";
import { showToast } from "@/stores";
import { CryptoAssetQuotesDialog } from "./CryptoAssetQuotesDialog";
import { CryptoNetworkAssetQuoteForm } from "./CryptoNetworkAssetQuoteForm";
import { networkQuoteSource, networkQuoteSourceLabel } from "./network-quote-source";
import type { AdminCryptoNetworkAssetQuote } from "./types";
import { useApprovedCryptoNetworks } from "./use-crypto-networks";

type Editing = AdminCryptoNetworkAssetQuote | "new" | null;

function NetworkQuoteList({
	asset,
	networks,
	rules,
	onEdit,
}: {
	asset: StoredCryptoAsset;
	networks: readonly { chainId: string | null; iconUrl: string | null; id: string; name: string }[];
	rules: readonly AdminCryptoNetworkAssetQuote[];
	onEdit: (rule: AdminCryptoNetworkAssetQuote) => void;
}) {
	const queryClient = useQueryClient();
	const networkNames = new Map(networks.map(network => [network.id, network.name]));
	for (const rule of rules) networkNames.set(rule.networkId, rule.networkName);
	return (
		<ul className="space-y-2">
			{rules.map(rule => {
				const network = networks.find(item => item.id === rule.networkId);
				const source = networkQuoteSource(rule);
				return (
					<li
						className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border p-3"
						key={rule.networkId}
					>
						<NetworkIcon iconUrl={network?.iconUrl ?? null} />
						<div className="min-w-0 flex-1 space-y-1">
							<p className="font-medium break-words">{rule.networkName}</p>
							<p className="text-muted-foreground text-sm break-words">
								{networkQuoteSourceLabel(rule, networkNames)}
							</p>
						</div>
						<ActionGroup>
							{(source === "MANUAL" || source === "PEG") && (
								<CryptoAssetQuotesDialog
									asset={asset}
									networkId={rule.networkId}
									networkName={rule.networkName}
									pegCurrency={source === "PEG" ? rule.pegCurrency : null}
									trigger={
										<Button
											aria-label={`Cotações manuais de ${asset.code} em ${rule.networkName}`}
											size="icon-sm"
											variant="outline"
										>
											<LuChartLine />
										</Button>
									}
								/>
							)}
							<Button
								aria-label={`Editar regra de ${rule.networkName}`}
								onClick={() => onEdit(rule)}
								size="icon-sm"
								variant="outline"
							>
								<LuPencil />
							</Button>
							<ConfirmActionButton
								aria-label={`Remover regra de ${rule.networkName}`}
								confirmation="Remover esta regra?"
								onConfirm={() =>
									deleteCryptoAssetsByCodeNetworkQuotesByNetworkId({
										path: { code: asset.code, networkId: rule.networkId },
									})
										.then(async () => {
											await queryClient.invalidateQueries();
											showToast("Regra de rede removida", "positive");
										})
										.catch(error => {
											showToast(error.message, "negative");
										})
								}
								size="icon-sm"
								variant="outline"
							>
								<LuTrash2 />
							</ConfirmActionButton>
						</ActionGroup>
					</li>
				);
			})}
		</ul>
	);
}

/** Per-network price rules of an asset; each replaces the asset-level quote only on its network. */
export function CryptoAssetNetworkQuotesDialog({
	asset,
	trigger,
}: {
	asset: StoredCryptoAsset;
	trigger: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState<Editing>(null);
	const networksQuery = useApprovedCryptoNetworks();
	const rulesQuery = useQuery({
		queryFn: () =>
			getCryptoAssetsByCodeNetworkQuotes({ path: { code: asset.code } }).then(result => result.data),
		queryKey: ["admin-crypto-assets", "network-quotes", asset.code],
	});
	const networks = networksQuery.data ?? [];
	return (
		<Dialog
			onOpenChange={value => {
				setOpen(value);
				if (!value) setEditing(null);
			}}
			open={open}
		>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Cotações por rede - {asset.code}</DialogTitle>
					<DialogDescription>
						Cada regra substitui a cotação do ativo somente na sua rede. Uma referência de preço
						pode apontar para outra criptomoeda e rede, formando uma conversão em cadeia sem
						ciclos.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<DialogBody>
						<div className="space-y-4">
							{rulesQuery.isPending || networksQuery.isPending ? (
								<div className="space-y-2">
									{[0, 1].map(id => (
										<Skeleton className="h-16 w-full rounded-xl" key={id} />
									))}
								</div>
							) : rulesQuery.isError || networksQuery.isError ? (
								<div className="space-y-3">
									<p role="alert">{(rulesQuery.error ?? networksQuery.error)?.message}</p>
									<ActionGroup>
										<Button
											onClick={() => {
												void rulesQuery.refetch();
												void networksQuery.refetch();
											}}
											variant="outline"
										>
											Tentar novamente
										</Button>
									</ActionGroup>
								</div>
							) : (
								<>
									{editing ? (
										<CryptoNetworkAssetQuoteForm
											asset={asset}
											editing={editing === "new" ? null : editing}
											key={editing === "new" ? "new" : editing.networkId}
											networkNames={
												new Map(
													rulesQuery.data.map(rule => [
														rule.networkId,
														rule.networkName,
													]),
												)
											}
											networks={networks}
											onCancel={() => setEditing(null)}
											onDone={() => setEditing(null)}
										/>
									) : (
										<ActionGroup>
											<Button
												disabled={rulesQuery.data.length >= networks.length}
												onClick={() => setEditing("new")}
												variant="outline"
											>
												<LuPlus />
												Adicionar regra
											</Button>
										</ActionGroup>
									)}
									{rulesQuery.data.length ? (
										<NetworkQuoteList
											asset={asset}
											networks={networks}
											onEdit={setEditing}
											rules={rulesQuery.data}
										/>
									) : editing ? null : (
										<p className="text-muted-foreground text-sm">
											Nenhuma regra por rede. Todas as redes usam a cotação do ativo.
										</p>
									)}
								</>
							)}
						</div>
					</DialogBody>
				)}
			</DialogContent>
		</Dialog>
	);
}
