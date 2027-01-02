import { FormSection } from "@/components/ui/FormSection";
import { cashbackRulesSummary, profileCashbackSummary } from "./card-rules-summary";
import { CashbackRuleList } from "./CashbackRuleList";
import { OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps } from "./profile-rules";

const options = [{ label: "Regras deste perfil", value: "OWN" }];

/** Cashback by store and payment: the institution's list or one of the profile, started from it. */
export function ProfileCashbackRulesSection({
	disabled,
	institution,
	onChange,
	rules,
}: ProfileRuleSectionProps) {
	const own = rules?.cashbackRules;
	return (
		<FormSection summary={profileCashbackSummary(rules)} title="Cashback por loja e pagamento">
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
				<OverrideSelect
					disabled={disabled}
					inherited={cashbackRulesSummary(institution)}
					label="Regras de cashback"
					onChange={value =>
						onChange(
							overrideRule(
								rules,
								"cashbackRules",
								value ? (own ?? institution.cashbackRules ?? []) : undefined,
							),
						)
					}
					options={options}
					value={own ? "OWN" : undefined}
				/>
				{own && (
					<CashbackRuleList
						cardTiers={institution.cardTiers}
						list={own}
						onChange={list => onChange(overrideRule(rules, "cashbackRules", list))}
					/>
				)}
			</fieldset>
		</FormSection>
	);
}
