import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { FormSection } from "@/components/ui/FormSection";
import { institutionCashbackSummary } from "./card-rules-summary";
import { CashbackRuleList } from "./CashbackRuleList";
import { CashbackYieldFields } from "./CashbackYieldFields";

/** Cashback by store and payment method of one scope: the institution default or a profile such as Meli+. */
export function CashbackRulesSection({
	disabled,
	onChange,
	rules,
}: {
	disabled: boolean;
	onChange: (rules: InstitutionCardRules) => void;
	rules: InstitutionCardRules;
}) {
	return (
		<FormSection summary={institutionCashbackSummary(rules)} title="Cashback por loja e pagamento">
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
				<CashbackYieldFields
					onChange={cashbackYield => onChange({ ...rules, cashbackYield })}
					value={rules.cashbackYield}
				/>
				<CashbackRuleList
					cardTiers={rules.cardTiers}
					list={rules.cashbackRules ?? []}
					onChange={cashbackRules => onChange({ ...rules, cashbackRules })}
				/>
			</fieldset>
		</FormSection>
	);
}
