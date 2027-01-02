import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { StoredCryptoAsset } from "@/components/crypto-assets";
import { useCryptoAssets } from "@/components/crypto-assets";
import { CurrencySelect } from "@/components/currency/CurrencySelect";
import { NetworkIcon } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { NumericField } from "@/components/ui/NumericField";
import { putCryptoAssetsByCodeNetworkQuotesByNetworkId } from "@/lib/api";
import { showToast } from "@/stores";
import { networkQuoteSource } from "./network-quote-source";
import type { AdminCryptoNetworkAssetQuote, NetworkQuoteSource } from "./types";

const SAME_NETWORK = "__same_network__";
const sourceLabels: Record<NetworkQuoteSource, string> = {
	MANUAL: "Manual (valores informados)",
	PEG: "Paridade com moeda fiduciária",
	REFERENCE: "Referência de preço em criptomoeda",
};

export function CryptoNetworkAssetQuoteForm({
	asset,
	editing,
	networkNames,
	networks,
	onCancel,
	onDone,
}: {
	asset: StoredCryptoAsset;
	/** Rule being edited; null creates a rule for a network without one. */
	editing: AdminCryptoNetworkAssetQuote | null;
	networkNames: ReadonlyMap<string, string>;
	networks: readonly { chainId: string | null; iconUrl: string | null; id: string; name: string }[];
	onCancel: () => void;
	onDone: () => void;
}) {
	const queryClient = useQueryClient();
	const catalog = useCryptoAssets();
	const [networkId, setNetworkId] = useState(editing?.networkId ?? "");
	const [source, setSource] = useState<NetworkQuoteSource>(
		editing ? networkQuoteSource(editing) : "REFERENCE",
	);
	const [base, setBase] = useState(editing?.baseAssetCode ?? "");
	const [baseNetwork, setBaseNetwork] = useState(editing?.baseNetworkId ?? SAME_NETWORK);
	const [units, setUnits] = useState(editing?.baseAssetUnits ?? "1");
	const [peg, setPeg] = useState(editing?.pegCurrency ?? "USD");
	const [pending, setPending] = useState(false);
	const networkOptions = networks.filter(
		network => network.id === editing?.networkId || !networkNames.has(network.id),
	);
	const baseNetworkOptions = [
		{
			label: networkId ? `Mesma rede (${networkNames.get(networkId) ?? networkId})` : "Mesma rede",
			special: true,
			value: SAME_NETWORK,
		},
		...networks.map(network => ({
			icon: <NetworkIcon iconUrl={network.iconUrl} />,
			keywords: network.chainId ? [network.chainId] : undefined,
			label: network.name,
			value: network.id,
		})),
	];
	const normalizedUnits = units.trim();
	const validUnits = /^\d{1,18}(\.\d{1,18})?$/.test(normalizedUnits) && /[1-9]/.test(normalizedUnits);
	const targetNetwork = editing?.networkId ?? networkId;
	const sameAssetSameNetwork =
		base === asset.code && (baseNetwork === SAME_NETWORK || baseNetwork === targetNetwork);
	const validSource =
		source === "REFERENCE"
			? Boolean(base) && validUnits && !sameAssetSameNetwork
			: source !== "PEG" || Boolean(peg);
	const validNetwork = Boolean(editing || networkId);
	return (
		<form
			className="space-y-4 rounded-xl border p-4"
			onSubmit={event => {
				event.preventDefault();
				const body = {
					baseAssetCode: source === "REFERENCE" ? base : null,
					baseAssetUnits: source === "REFERENCE" ? normalizedUnits : null,
					baseNetworkId:
						source === "REFERENCE" && baseNetwork !== SAME_NETWORK ? baseNetwork : null,
					pegCurrency: source === "PEG" ? peg : null,
				};
				setPending(true);
				void putCryptoAssetsByCodeNetworkQuotesByNetworkId({
					body,
					path: { code: asset.code, networkId: targetNetwork },
				})
					.then(async () => {
						await queryClient.invalidateQueries();
						showToast("Regra de rede salva", "positive");
						onDone();
					})
					.catch(error => showToast(error.message, "negative"))
					.finally(() => setPending(false));
			}}
		>
			<CustomSelect
				disabled={Boolean(editing)}
				label="Rede"
				onValueChange={setNetworkId}
				options={networkOptions.map(network => ({
					icon: <NetworkIcon iconUrl={network.iconUrl} />,
					keywords: network.chainId ? [network.chainId] : undefined,
					label: network.name,
					value: network.id,
				}))}
				placeholder="Ex: Henesys"
				required
				searchable
				value={editing?.networkId ?? networkId}
			/>
			<CustomSelect
				autoSelectSingle={false}
				label="Cotação nesta rede"
				onValueChange={value => setSource(value as NetworkQuoteSource)}
				options={(["REFERENCE", "PEG", "MANUAL"] as const).map(value => ({
					label: sourceLabels[value],
					value,
				}))}
				placeholder="Ex: Referência de preço em criptomoeda"
				required
				value={source}
			/>
			{source === "REFERENCE" && (
				<>
					<CustomSelect
						autoSelectSingle={false}
						error={catalog.error?.message}
						isLoading={catalog.isPending}
						label="Criptomoeda de referência"
						onRetry={() => void catalog.refetch()}
						onValueChange={setBase}
						options={(catalog.data ?? []).map(item => ({
							keywords: [item.code, item.name],
							label: `${item.code} - ${item.name}`,
							value: item.code,
						}))}
						placeholder="Ex: NXPC - Nexpace"
						required
						searchable
						value={base}
					/>
					<CustomSelect
						label="Rede da criptomoeda de referência"
						onValueChange={setBaseNetwork}
						options={baseNetworkOptions}
						placeholder="Ex: Avalanche"
						required
						searchable
						value={baseNetwork}
					/>
					{sameAssetSameNetwork && (
						<p className="text-destructive text-sm" role="alert">
							Para referenciar a mesma criptomoeda, escolha outra rede.
						</p>
					)}
					<NumericField
						decimalScale={18}
						description={`Ex: 1 ${base || "unidade da base"} = 100000 ${asset.code}. Use 1 para a mesma cotação da referência.`}
						id={`network-quote-units-${editing?.networkId ?? "new"}`}
						label={`1 ${base || "unidade da base"} em ${asset.code}`}
						onValueChange={setUnits}
						placeholder="Ex: 100000"
						required
						value={units}
					/>
				</>
			)}
			{source === "PEG" && (
				<CurrencySelect assetKind="fiat" label="Paridade com" onValueChange={setPeg} value={peg} />
			)}
			{source === "MANUAL" && (
				<p className="text-muted-foreground text-sm">
					Depois de salvar, informe as cotações no botão de cotações manuais desta rede. Até a
					primeira cotação, totais com esta criptomoeda nesta rede ficam indisponíveis.
				</p>
			)}
			<ActionGroup>
				<Button disabled={pending} onClick={onCancel} type="button" variant="outline">
					Descartar
				</Button>
				<Button disabled={pending || !validNetwork || !validSource} type="submit">
					Salvar regra
				</Button>
			</ActionGroup>
		</form>
	);
}
