import { CARD_NETWORKS, type CardNetwork } from "@zaimu/finance/card-identity";
import {
	type InstitutionCardRules,
	isRuleDefined,
	withCardRule,
} from "@zaimu/finance/institution-card-rules";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { CardRewardFields, newReward } from "./CardRewardFields";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { INSTALLMENT_OPTIONS, TRANSITION_OPTIONS, YES_NO_OPTIONS } from "./rule-options";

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
			<OverrideSelect
				inherited={optionLabel(TRANSITION_OPTIONS, "NEXT_CYCLE")}
				label="Troca do vencimento"
				onChange={transitionMode => onChange({ ...value, transitionMode })}
				options={TRANSITION_OPTIONS}
				value={value.transitionMode}
			/>
			<OverrideSelect
				inherited={optionLabel(INSTALLMENT_OPTIONS, "PER_MONTH")}
				label="Parcelas após troca do vencimento"
				onChange={installmentMode => onChange({ ...value, installmentMode })}
				options={INSTALLMENT_OPTIONS}
				value={value.installmentMode}
			/>
			<OverrideSelect
				inherited="Não"
				label="Ajustar vencimento para dia útil"
				onChange={next => onChange(withCardRule(value, "workingDueDate", next))}
				options={YES_NO_OPTIONS}
				value={isRuleDefined(value, "workingDueDate") ? value.workingDueDate : undefined}
			/>
			<OverrideSelect
				inherited="Não"
				label="Cartões oferecem cashback ou pontos"
				onChange={offers =>
					onChange(
						withCardRule(
							value,
							"cashback",
							offers ? (reward ?? newReward("CASHBACK")) : offers === false ? null : undefined,
						),
					)
				}
				options={YES_NO_OPTIONS}
				value={isRuleDefined(value, "cashback") ? reward !== null : undefined}
			/>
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
