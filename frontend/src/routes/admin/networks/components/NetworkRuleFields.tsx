import { cryptoAssets } from "@zaimu/finance/crypto-assets";
import { currencyLabel } from "@/components/currency/CurrencySelect";
import { NetworkIcon } from "@/components/network-suggestions";
import { CustomSelect } from "@/components/ui/CustomSelect";
import type { AdminNetwork } from "./types";

export interface NetworkRules {
	allowedAssetCodes: string[];
	allowedDestinationIds: string[];
}

const toggle = (values: string[], value: string) =>
	values.includes(value) ? values.filter(item => item !== value) : [...values, value];
const groupOf = (selected: boolean) => (selected ? "Selecionados" : "Disponíveis");

/** Optional restrictions of a network. Nothing selected means no restriction. */
export function NetworkRuleFields({
	network,
	networks,
	onChange,
	rules,
}: {
	network: AdminNetwork;
	networks: AdminNetwork[];
	onChange: (rules: NetworkRules) => void;
	rules: NetworkRules;
}) {
	// Rules may name assets the app does not offer yet.
	const codes = [
		...new Set([
			...rules.allowedAssetCodes,
			...network.allowedAssetCodes,
			...cryptoAssets.map(asset => asset.code),
		]),
	];
	const destinations = networks.filter(item => item.status === "APPROVED" && item.id !== network.id);
	const selectedFirst = <T extends { value: string }>(options: T[], selected: string[]) => [
		...options.filter(option => selected.includes(option.value)),
		...options.filter(option => !selected.includes(option.value)),
	];
	return (
		<>
			<CustomSelect
				label="Ativos permitidos"
				maxVisible={100}
				onValueChange={code =>
					onChange({ ...rules, allowedAssetCodes: toggle(rules.allowedAssetCodes, code) })
				}
				options={selectedFirst(
					codes.map(code => ({
						group: groupOf(rules.allowedAssetCodes.includes(code)),
						keywords: [code],
						label: cryptoAssets.some(asset => asset.code === code) ? currencyLabel(code) : code,
						value: code,
					})),
					rules.allowedAssetCodes,
				)}
				placeholder="Qualquer ativo"
				values={rules.allowedAssetCodes}
			/>
			<CustomSelect
				label="Destinos de transferência permitidos"
				maxVisible={100}
				onValueChange={id =>
					onChange({ ...rules, allowedDestinationIds: toggle(rules.allowedDestinationIds, id) })
				}
				options={selectedFirst(
					destinations.map(item => ({
						group: groupOf(rules.allowedDestinationIds.includes(item.id)),
						icon: <NetworkIcon iconUrl={item.iconUrl} />,
						keywords: item.chainId ? [item.chainId] : undefined,
						label: item.name,
						value: item.id,
					})),
					rules.allowedDestinationIds,
				)}
				placeholder="Qualquer rede"
				values={rules.allowedDestinationIds}
			/>
			<p className="text-muted-foreground text-sm">
				Sem seleção, não há restrição. Preencha só quando a rede realmente recusar os demais: quem usa
				o app não conseguirá escolher o que ficar de fora. Registros existentes são mantidos.
			</p>
		</>
	);
}
