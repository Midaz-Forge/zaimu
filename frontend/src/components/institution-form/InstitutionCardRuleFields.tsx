import { CARD_NETWORKS, type CardNetwork } from "@zaimu/finance/card-identity";
import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { CardRewardFields, newReward } from "./CardRewardFields";
import { INSTALLMENT_OPTIONS, TRANSITION_OPTIONS } from "./rule-options";

export function InstitutionCardRuleFields({
	value,
	onChange,
}: {
	value: InstitutionCardRules;
	onChange: (value: InstitutionCardRules) => void;
}) {
	const reward = value.cashback;
	const setReward = (patch: Partial<NonNullable<InstitutionCardRules["cashback"]>>) => {
		if (reward) onChange({ ...value, cashback: { ...reward, ...patch } });
	};
	return (
		<div className="space-y-4">
			<CustomSelect
				label="Bandeira padrão"
				onValueChange={network => {
					const { cardNetwork: _, ...rest } = value;
					onChange(network ? { ...rest, cardNetwork: network as CardNetwork } : rest);
				}}
				options={[
					{ label: "Sem bandeira padrão", special: true, value: "" },
					...CARD_NETWORKS.map(network => ({
						label: CARD_NETWORK_LABELS[network],
						value: network,
					})),
				]}
				placeholder="Ex: Mastercard"
				value={value.cardNetwork ?? ""}
			/>
			<CustomSelect
				label="Troca do vencimento"
				onValueChange={mode =>
					onChange({ ...value, transitionMode: mode as "EXTRA_CYCLE" | "NEXT_CYCLE" })
				}
				options={TRANSITION_OPTIONS}
				placeholder="Ex: Próximo ciclo mensal"
				value={value.transitionMode ?? "NEXT_CYCLE"}
			/>
			<CustomSelect
				label="Parcelas após troca do vencimento"
				onValueChange={mode =>
					onChange({ ...value, installmentMode: mode as "PER_CYCLE" | "PER_MONTH" })
				}
				options={INSTALLMENT_OPTIONS}
				placeholder="Ex: Uma parcela por mês"
				value={value.installmentMode ?? "PER_MONTH"}
			/>
			<CheckboxField
				checkboxProps={{
					checked: value.workingDueDate,
					onCheckedChange: checked => onChange({ ...value, workingDueDate: checked === true }),
				}}
			>
				Ajustar vencimento para dia útil
			</CheckboxField>
			<CheckboxField
				checkboxProps={{
					checked: reward !== null,
					onCheckedChange: checked =>
						onChange({
							...value,
							cashback: checked === true ? newReward("CASHBACK") : null,
						}),
				}}
			>
				Cartões oferecem cashback ou pontos
			</CheckboxField>
			{reward && (
				<>
					<CustomSelect
						label="Tipo de recompensa"
						onValueChange={kind =>
							setReward({
								assetCode: undefined,
								conversionAmount: null,
								conversionPoints: null,
								kind: kind as "CASHBACK" | "POINTS",
							})
						}
						options={[
							{ label: "Cashback em dinheiro", value: "CASHBACK" },
							{ label: "Pontos", value: "POINTS" },
						]}
						placeholder="Ex: Cashback em dinheiro"
						value={reward.kind}
					/>
					<CardRewardFields
						onChange={cashback => onChange({ ...value, cashback })}
						reward={reward}
					/>
				</>
			)}
		</div>
	);
}
