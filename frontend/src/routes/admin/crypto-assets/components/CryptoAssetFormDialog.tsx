import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { CurrencySelect } from "@/components/currency/CurrencySelect";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { NumericField } from "@/components/ui/NumericField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { patchCryptoAssetsByCode, postCryptoAssets } from "@/lib/api";
import { showToast } from "@/stores";
import { useCurrencyStore } from "@/stores/currency";
import { quoteSource } from "./quote-source";
import type { AdminCryptoAsset, QuoteSource } from "./types";
import { useCryptoAssets } from "./use-crypto-assets";

const sourceLabels: Record<QuoteSource, string> = {
	MANUAL: "Manual (valores informados)",
	MARKET: "Mercado",
	PEG: "Paridade com moeda fiduciária",
	REFERENCE: "Referência de preço em criptomoeda",
};

function CryptoAssetForm({ asset, onClose }: { asset?: AdminCryptoAsset; onClose: () => void }) {
	const queryClient = useQueryClient();
	const catalog = useCryptoAssets();
	const [name, setName] = useDebouncedInput(asset?.name ?? "", () => undefined);
	const [code, setCode] = useDebouncedInput(asset?.code ?? "", () => undefined);
	const [decimals, setDecimals] = useDebouncedInput(String(asset?.decimals ?? ""), () => undefined);
	const [source, setSource] = useState<QuoteSource>(asset ? quoteSource(asset) : "REFERENCE");
	const [base, setBase] = useState(asset?.baseAssetCode ?? "");
	const [units, setUnits] = useState(asset?.baseAssetUnits ?? "1");
	const [peg, setPeg] = useState(asset?.pegCurrency ?? "USD");
	const [pending, setPending] = useState(false);
	const hasReferences = Boolean(asset && catalog.data?.some(item => item.baseAssetCode === asset.code));
	const bases = catalog.data?.filter(item => !item.baseAssetCode && item.code !== asset?.code) ?? [];
	// Market assets keep their provider; the others choose between a peg and manual values.
	const sources: QuoteSource[] = [
		...(asset?.marketQuote ? (["MARKET"] as const) : (["PEG", "MANUAL"] as const)),
		...(hasReferences ? [] : (["REFERENCE"] as const)),
	];
	const normalizedUnits = units.trim();
	const validUnits = /^\d{1,18}(\.\d{1,18})?$/.test(normalizedUnits) && /[1-9]/.test(normalizedUnits);
	const validSource =
		source === "REFERENCE" ? Boolean(base) && validUnits : source !== "PEG" || Boolean(peg);
	const validCode = /^[A-Z0-9]{2,12}$/.test(code);
	const minimumDecimals = asset?.decimals ?? 0;
	const validDecimals =
		/^\d{1,2}$/.test(decimals) && Number(decimals) >= minimumDecimals && Number(decimals) <= 18;
	return (
		<form
			className="contents"
			onSubmit={event => {
				event.preventDefault();
				const body = {
					baseAssetCode: source === "REFERENCE" ? base : null,
					baseAssetUnits: source === "REFERENCE" ? normalizedUnits : null,
					decimals: Number(decimals),
					name: name.trim(),
					pegCurrency: source === "PEG" ? peg : null,
				};
				setPending(true);
				void (
					asset
						? patchCryptoAssetsByCode({ body, path: { code: asset.code } })
						: postCryptoAssets({ body: { ...body, code } })
				)
					.then(async () => {
						// Names and quote sources reach any converted value on screen.
						await Promise.all([
							queryClient.invalidateQueries(),
							useCurrencyStore.getState().refreshCryptoAssets(),
						]);
						showToast(asset ? "Criptomoeda atualizada" : "Criptomoeda criada", "positive");
						onClose();
					})
					.catch(error => showToast(error.message, "negative"))
					.finally(() => setPending(false));
			}}
		>
			<DialogBody>
				<div className="space-y-4">
					<FormField
						id="crypto-asset-name"
						label="Nome"
						maxLength={100}
						name="crypto-asset-name"
						onChange={event => setName(event.currentTarget.value)}
						placeholder="Ex: Meli Dólar"
						required
						type="text"
						value={name}
					/>
					<FormField
						disabled={Boolean(asset)}
						id="crypto-asset-code"
						label="Símbolo"
						maxLength={12}
						name="crypto-asset-code"
						onChange={event =>
							setCode(event.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
						}
						placeholder="Ex: MUSD"
						required
						type="text"
						value={code}
					/>
					<CustomSelect
						autoSelectSingle={false}
						label="Cotação"
						onValueChange={value => setSource(value as QuoteSource)}
						options={sources.map(value => ({ label: sourceLabels[value], value }))}
						placeholder="Ex: Paridade com moeda fiduciária"
						required
						value={source}
					/>
					{hasReferences && (
						<p className="text-muted-foreground text-sm">
							Esta criptomoeda é referência de outras, por isso não pode referenciar outra.
						</p>
					)}
					{source === "REFERENCE" && (
						<CustomSelect
							autoSelectSingle={false}
							error={catalog.error?.message}
							isLoading={catalog.isPending}
							label="Criptomoeda de referência"
							onRetry={() => void catalog.refetch()}
							onValueChange={value => {
								setBase(value);
								const selected = bases.find(item => item.code === value);
								if (!asset && selected) setDecimals(String(selected.decimals));
							}}
							options={bases.map(item => ({
								keywords: [item.code, item.name],
								label: `${item.code} - ${item.name}`,
								value: item.code,
							}))}
							placeholder="Ex: USDC - USDC"
							required
							searchable
							value={base}
						/>
					)}
					{source === "REFERENCE" && (
						<NumericField
							decimalScale={18}
							description={`Ex: 1 ${base || "unidade da base"} = 100000 ${code || "unidades"}. Use 1 para a mesma cotação da referência.`}
							id="crypto-asset-units"
							label={`1 ${base || "unidade da base"} em ${code || "unidades"}`}
							onValueChange={setUnits}
							placeholder="Ex: 100000"
							required
							value={units}
						/>
					)}
					{source === "PEG" && (
						<>
							<CurrencySelect
								assetKind="fiat"
								label="Paridade com"
								onValueChange={setPeg}
								value={peg}
							/>
							<p className="text-muted-foreground text-sm">
								Cada unidade vale 1 {peg}. Para corrigir um dia específico, informe uma
								cotação manual na lista de criptomoedas.
							</p>
						</>
					)}
					{source === "MANUAL" && (
						<p className="text-muted-foreground text-sm">
							Informe os valores no botão de cotações da lista. Até a primeira cotação, totais
							com esta criptomoeda ficam indisponíveis.
						</p>
					)}
					<FormField
						disabled={minimumDecimals === 18}
						id="crypto-asset-decimals"
						inputMode="numeric"
						label={`Casas decimais (${minimumDecimals} a 18)`}
						maxLength={2}
						name="crypto-asset-decimals"
						onChange={event => setDecimals(event.currentTarget.value.replace(/\D/g, ""))}
						placeholder="Ex: 6"
						required
						type="text"
						value={decimals}
					/>
				</div>
			</DialogBody>
			<DialogFooter>
				<Button disabled={pending} onClick={onClose} type="button" variant="outline">
					Descartar
				</Button>
				<Button
					disabled={pending || !name.trim() || !validSource || !validCode || !validDecimals}
					type="submit"
				>
					Salvar
				</Button>
			</DialogFooter>
		</form>
	);
}

/** Admin dialog to create or edit a crypto asset; changes publish immediately. */
export function CryptoAssetFormDialog({ asset, trigger }: { asset?: AdminCryptoAsset; trigger: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{asset ? `Editar criptomoeda - ${asset.code}` : "Criar criptomoeda"}
					</DialogTitle>
					<DialogDescription>
						{asset
							? "O símbolo não muda: para usar outro, crie uma referência de preço desta criptomoeda. As casas decimais só podem aumentar."
							: "O símbolo não pode ser alterado depois, e as casas decimais só podem aumentar."}
					</DialogDescription>
				</DialogHeader>
				{open && <CryptoAssetForm asset={asset} onClose={() => setOpen(false)} />}
			</DialogContent>
		</Dialog>
	);
}
