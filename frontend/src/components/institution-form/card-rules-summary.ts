import type { CashbackDestinationType, CashbackPaymentScope } from "@zaimu/finance/cashback-rules";
import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";

export interface RuleLine {
	label: string;
	value: string;
}

const percent = (value: number) => `${String(value).replace(".", ",")}%`;

export const cashbackScopeLabels: Record<CashbackPaymentScope, string> = {
	ANY: "Qualquer pagamento",
	INSTITUTION: "Cartão ou conta da instituição",
	INSTITUTION_ACCOUNT: "Conta da instituição (Pix, débito ou saldo)",
	INSTITUTION_CARD: "Cartão de crédito da instituição",
};
export const cashbackDestinationLabels: Record<CashbackDestinationType, string> = {
	CASH: "Dinheiro",
	CHECKING: "Conta corrente",
	CRYPTO: "Cripto",
	REWARDS: "Cashback",
	SAVINGS: "Poupança",
};

/** Readable label/value lines of card rules, used by the form summary and the review diff. */
export function describeCardRules(rules: InstitutionCardRules | null | undefined): RuleLine[] {
	const reward = rules?.cashback;
	const lines: RuleLine[] = [
		{
			label: "Bandeira padrão",
			value: rules?.cardNetwork ? CARD_NETWORK_LABELS[rules.cardNetwork] : "Nenhuma",
		},
		{
			label: "Troca do vencimento",
			value:
				rules?.transitionMode === "EXTRA_CYCLE"
					? "Permite ciclo extra no mesmo mês"
					: "Aplica no próximo ciclo mensal",
		},
		{
			label: "Parcelas após troca do vencimento",
			value: rules?.installmentMode === "PER_CYCLE" ? "Uma parcela por ciclo" : "Uma parcela por mês",
		},
		{
			label: "Vencimento em dia útil",
			value: rules?.workingDueDate ? "Sim" : "Não",
		},
		{
			label: "Empréstimos",
			value: loanRulesSummary(rules),
		},
	];
	for (const rule of rules?.cashbackRules ?? [])
		lines.push({
			label: `Cashback: ${rule.name || "sem nome"}`,
			value: [
				`${percent(rule.rate)}${rule.cumulative ? " acumulativo" : ""}`,
				rule.stores.length ? rule.stores.join(", ") : "todas as lojas",
				cashbackScopeLabels[rule.paymentScope],
				`${cashbackDestinationLabels[rule.destinationType]} em ${rule.assetCode ?? "moeda da compra"}`,
				rule.estimatedDays === null ? "na hora" : `em ${rule.estimatedDays} dias, após confirmação`,
			].join(" - "),
		});
	if (!reward) {
		lines.push({ label: "Recompensa", value: "Nenhuma" });
		return lines;
	}
	if (reward.kind === "POINTS") {
		lines.push({
			label: "Recompensa",
			value: `Pontos - ${String(reward.rate)} a cada 100 gastos${
				reward.conversionPoints !== null
					? `, ${reward.conversionPoints} pontos valem ${reward.conversionAmount}`
					: ""
			}`,
		});
	} else {
		lines.push({
			label: "Recompensa",
			value: `Cashback ${percent(reward.rate)}${reward.assetCode ? ` em ${reward.assetCode}` : ""}`,
		});
	}
	if (reward.yieldPeriod !== null)
		lines.push({
			label: "Rendimento da recompensa",
			value: `${percent(reward.yieldReferencePercentage ?? 0)} de ${percent(reward.yieldReferenceRate ?? 0)} ${
				reward.yieldPeriod === "YEARLY" ? "ao ano" : "ao mês"
			}`,
		});
	return lines;
}

/** One-line summary of the most relevant parts of card rules. */
export function cardRulesSummary(rules: InstitutionCardRules | null | undefined) {
	const lines = describeCardRules(rules);
	const reward = lines.find(line => line.label === "Recompensa")?.value ?? "Nenhuma";
	const transition = lines.find(line => line.label === "Troca do vencimento")!.value;
	const network = rules?.cardNetwork;
	return `${reward} - ${transition.toLowerCase()}${network ? ` - ${CARD_NETWORK_LABELS[network]}` : ""}`;
}

/** One-line summary of the cashback rules by store and payment method. */
export function cashbackRulesSummary(rules: InstitutionCardRules | null | undefined) {
	const list = rules?.cashbackRules ?? [];
	return list.length
		? list.map(rule => `${rule.name || "Sem nome"} ${percent(rule.rate)}`).join(", ")
		: "Nenhuma regra";
}

/** One-line summary of the lender's loan conventions. */
export function loanRulesSummary(rules: InstitutionCardRules | null | undefined) {
	const loan = rules?.loan;
	const payment = rules?.loanPaymentSameInstitution
		? ", pagamento só por contas da própria instituição"
		: "";
	if (!loan) return `Regras desconhecidas: cada contrato informa${payment}`;
	return `${loan.dayCount === "ACTUAL_30" ? "Dias corridos (dias ÷ 30)" : "Meses cheios"}${
		loan.workingDueDate ? ", vencimento em dia útil" : ""
	}${payment}`;
}
