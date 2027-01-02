import { FormSection } from "@/components/ui/FormSection";
import { cashbackRulesSummary, cashbackYieldSummary, profileCashbackSummary } from "./card-rules-summary";
import { CashbackRuleList } from "./CashbackRuleList";
import { CashbackYieldInputs, newCashbackYield } from "./CashbackYieldFields";
import { OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps } from "./profile-rules";

/** Cashback by store and payment: the institution's rules always apply, and the profile adds its own. */
export function ProfileCashbackRulesSection({
	disabled,
	institution,
	onChange,
	rules,
}: ProfileRuleSectionProps) {
	const own = rules?.cashbackRules ?? [];
	const yieldValue = rules?.cashbackYield;
	const yieldMode = yieldValue === undefined ? undefined : yieldValue === null ? "NONE" : "CUSTOM";
	return (
		<FormSection summary={profileCashbackSummary(rules)} title="Cashback por loja e pagamento">
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
				<OverrideSelect
					disabled={disabled}
					inherited={cashbackYieldSummary(institution.cashbackYield)}
					label="Rendimento do cashback"
					onChange={mode =>
						onChange(
							overrideRule(
								rules,
								"cashbackYield",
								mode === undefined
									? undefined
									: mode === "NONE"
										? null
										: (institution.cashbackYield ?? newCashbackYield()),
							),
						)
					}
					options={[
						{ label: "Sem rendimento", value: "NONE" },
						{ label: "Taxa fixa", value: "CUSTOM" },
					]}
					value={yieldMode}
				/>
				{yieldMode === "CUSTOM" && yieldValue && (
					<CashbackYieldInputs
						onChange={cashbackYield =>
							onChange(overrideRule(rules, "cashbackYield", cashbackYield))
						}
						value={yieldValue}
					/>
				)}
				<p className="text-muted-foreground m-0 text-sm">
					Regras da instituição: {cashbackRulesSummary(institution)}. As regras deste perfil
					somam-se a elas, e uma regra com o mesmo identificador substitui a da instituição.
				</p>
				<CashbackRuleList
					cardTiers={institution.cardTiers}
					list={own}
					onChange={list =>
						onChange(overrideRule(rules, "cashbackRules", list.length ? list : undefined))
					}
				/>
			</fieldset>
		</FormSection>
	);
}
