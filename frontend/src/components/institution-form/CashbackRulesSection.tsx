import type { CashbackRule } from "@zaimu/finance/cashback-rules";
import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { FormSection } from "@/components/ui/FormSection";
import { cashbackRulesSummary } from "./card-rules-summary";
import { CashbackRuleFields } from "./CashbackRuleFields";

const newRule = (): CashbackRule => ({
	assetCode: null,
	cumulative: false,
	destinationType: "REWARDS",
	estimatedDays: null,
	id: crypto.randomUUID(),
	name: "",
	networkId: null,
	paymentScope: "ANY",
	rate: 0,
	stores: [],
});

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
	const list = rules.cashbackRules ?? [];
	const setList = (cashbackRules: CashbackRule[]) => onChange({ ...rules, cashbackRules });
	return (
		<FormSection summary={cashbackRulesSummary(rules)} title="Cashback por loja e pagamento">
			<fieldset className="grid min-w-0 gap-4" disabled={disabled}>
				<p className="text-muted-foreground m-0 text-sm">
					Entre as regras que servem à compra vale a mais específica: loja, depois forma de
					pagamento. Ela substitui o cashback do cartão desta instituição, a menos que seja
					acumulativa.
				</p>
				{list.map((rule, index) => (
					<CashbackRuleFields
						key={rule.id}
						onChange={next => setList(list.with(index, next))}
						onRemove={() => setList(list.filter(item => item.id !== rule.id))}
						rule={rule}
					/>
				))}
				<Button
					className="justify-self-end"
					onClick={() => setList([...list, newRule()])}
					type="button"
					variant="outline"
				>
					<LuPlus /> Adicionar regra
				</Button>
			</fieldset>
		</FormSection>
	);
}
