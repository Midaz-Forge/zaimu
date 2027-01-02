import type { CashbackRule } from "@zaimu/finance/cashback-rules";
import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { CashbackRuleFields } from "./CashbackRuleFields";

const newRule = (): CashbackRule => ({
	assetCode: "BRL",
	cardTiers: [],
	cumulative: false,
	destinationType: "REWARDS",
	estimatedDays: null,
	id: crypto.randomUUID(),
	name: "",
	networkId: null,
	paymentScope: "ANY",
	rate: 0,
	restrictedStore: null,
	stores: [],
	tags: [],
});

/** Editable cashback rules, for the institution or one of its profiles. */
export function CashbackRuleList({
	cardTiers,
	list,
	onChange,
}: {
	cardTiers?: string[];
	list: CashbackRule[];
	onChange: (list: CashbackRule[]) => void;
}) {
	return (
		<>
			<p className="text-muted-foreground m-0 text-sm">
				Entre as regras que servem à compra vale a mais específica: loja, depois tags, depois nível do
				cartão, depois forma de pagamento. Ela substitui o cashback do cartão desta instituição, a
				menos que seja acumulativa. Regras acumulativas somam entre si e ao cashback do cartão.
			</p>
			{list.map((rule, index) => (
				<CashbackRuleFields
					cardTiers={cardTiers}
					key={rule.id}
					onChange={next => onChange(list.with(index, next))}
					onRemove={() => onChange(list.filter(item => item.id !== rule.id))}
					rule={rule}
				/>
			))}
			<Button
				className="justify-self-end"
				onClick={() => onChange([...list, newRule()])}
				type="button"
				variant="outline"
			>
				<LuPlus /> Adicionar regra
			</Button>
		</>
	);
}
