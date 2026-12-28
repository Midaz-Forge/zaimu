import { CARD_NETWORKS, type CardNetwork } from "@zaimu/finance/card-identity";
import { type InstitutionCardRules, mergeProfileRules } from "@zaimu/finance/institution-card-rules";
import { FormSection } from "@/components/ui/FormSection";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { cardRewardSummary, cardRulesSummary } from "./card-rules-summary";
import { CardRewardFields, newReward } from "./CardRewardFields";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps, profileSummary } from "./profile-rules";
import { INSTALLMENT_OPTIONS, TRANSITION_OPTIONS, YES_NO_OPTIONS } from "./rule-options";

type RewardKind = NonNullable<InstitutionCardRules["cashback"]>["kind"];
const networkOptions: { label: string; special?: boolean; value: CardNetwork | null }[] = [
	{ label: "Sem bandeira padrão", special: true, value: null },
	...CARD_NETWORKS.map(network => ({ label: CARD_NETWORK_LABELS[network], value: network })),
];
const rewardOptions: { label: string; special?: boolean; value: RewardKind | null }[] = [
	{ label: "Sem recompensa", special: true, value: null },
	{ label: "Cashback em dinheiro", value: "CASHBACK" },
	{ label: "Pontos", value: "POINTS" },
];

/** Card rules a profile can change, one by one; a reward of its own shows all of its settings. */
export function ProfileCardRulesSection({ disabled, institution, onChange, rules }: ProfileRuleSectionProps) {
	const reward = rules?.cashback;
	const setReward = (kind: RewardKind | null | undefined) =>
		onChange(
			overrideRule(
				rules,
				"cashback",
				// Starting from the institution's reward leaves only the difference to type.
				kind ? (institution.cashback?.kind === kind ? institution.cashback : newReward(kind)) : kind,
			),
		);
	return (
		<FormSection
			summary={profileSummary(
				rules,
				["cardNetwork", "transitionMode", "installmentMode", "workingDueDate", "cashback"],
				cardRulesSummary(mergeProfileRules(institution, rules)),
			)}
			title="Regras de cartão"
		>
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
				<OverrideSelect
					disabled={disabled}
					inherited={
						institution.cardNetwork
							? CARD_NETWORK_LABELS[institution.cardNetwork]
							: "Sem bandeira"
					}
					label="Bandeira padrão"
					onChange={value => onChange(overrideRule(rules, "cardNetwork", value))}
					options={networkOptions}
					value={rules?.cardNetwork}
				/>
				<OverrideSelect
					disabled={disabled}
					inherited={optionLabel(TRANSITION_OPTIONS, institution.transitionMode ?? "NEXT_CYCLE")}
					label="Troca do vencimento"
					onChange={value => onChange(overrideRule(rules, "transitionMode", value))}
					options={TRANSITION_OPTIONS}
					value={rules?.transitionMode}
				/>
				<OverrideSelect
					disabled={disabled}
					inherited={optionLabel(INSTALLMENT_OPTIONS, institution.installmentMode ?? "PER_MONTH")}
					label="Parcelas após troca do vencimento"
					onChange={value => onChange(overrideRule(rules, "installmentMode", value))}
					options={INSTALLMENT_OPTIONS}
					value={rules?.installmentMode}
				/>
				<OverrideSelect
					disabled={disabled}
					inherited={institution.workingDueDate ? "Sim" : "Não"}
					label="Ajustar vencimento para dia útil"
					onChange={value => onChange(overrideRule(rules, "workingDueDate", value))}
					options={YES_NO_OPTIONS}
					value={rules?.workingDueDate}
				/>
				<OverrideSelect
					disabled={disabled}
					inherited={cardRewardSummary(institution)}
					label="Recompensa do cartão"
					onChange={setReward}
					options={rewardOptions}
					value={reward ? reward.kind : reward}
				/>
				{reward && (
					<CardRewardFields
						onChange={cashback => onChange(overrideRule(rules, "cashback", cashback))}
						reward={reward}
					/>
				)}
			</fieldset>
		</FormSection>
	);
}
