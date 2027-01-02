import { FormSection } from "@/components/ui/FormSection";
import { cashbackRulesSummary, profileCashbackSummary } from "./card-rules-summary";
import { CashbackRuleList } from "./CashbackRuleList";
import { overrideRule, type ProfileRuleSectionProps } from "./profile-rules";

/** Cashback by store and payment: the institution's rules always apply, and the profile adds its own. */
export function ProfileCashbackRulesSection({
	disabled,
	institution,
	onChange,
	rules,
}: ProfileRuleSectionProps) {
	const own = rules?.cashbackRules ?? [];
	return (
		<FormSection summary={profileCashbackSummary(rules)} title="Cashback por loja e pagamento">
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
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
