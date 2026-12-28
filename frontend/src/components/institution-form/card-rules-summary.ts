import type { CashbackDestinationType, CashbackPaymentScope } from "@zaimu/finance/cashback-rules";
import {
	type InstitutionCardRules,
	type InstitutionInvoiceRules,
	type InstitutionProfileRules,
	mergeProfileRules,
} from "@zaimu/finance/institution-card-rules";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { refundPolicyLabel } from "@/lib/refund-policies";

export interface RuleLine {
	/** Rules the line shows: a profile changing none of them follows the institution. */
	keys: (keyof InstitutionProfileRules)[];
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
			keys: ["cardNetwork"],
			label: "Bandeira padrão",
			value: rules?.cardNetwork ? CARD_NETWORK_LABELS[rules.cardNetwork] : "Nenhuma",
		},
		{
			keys: ["transitionMode"],
			label: "Troca do vencimento",
			value:
				rules?.transitionMode === "EXTRA_CYCLE"
					? "Permite ciclo extra no mesmo mês"
					: "Aplica no próximo ciclo mensal",
		},
		{
			keys: ["installmentMode"],
			label: "Parcelas após troca do vencimento",
			value: rules?.installmentMode === "PER_CYCLE" ? "Uma parcela por ciclo" : "Uma parcela por mês",
		},
		{
			keys: ["workingDueDate"],
			label: "Vencimento em dia útil",
			value: rules?.workingDueDate ? "Sim" : "Não",
		},
		{
			keys: ["loan", "loanPaymentSameInstitution"],
			label: "Empréstimos",
			value: loanRulesSummary(rules),
		},
	];
	for (const rule of rules?.cashbackRules ?? [])
		lines.push({
			keys: ["cashbackRules"],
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
		lines.push({ keys: ["cashback"], label: "Recompensa", value: "Nenhuma" });
		return lines;
	}
	if (reward.kind === "POINTS") {
		lines.push({
			keys: ["cashback"],
			label: "Recompensa",
			value: `Pontos - ${String(reward.rate)} a cada 100 gastos${
				reward.conversionPoints !== null
					? `, ${reward.conversionPoints} pontos valem ${reward.conversionAmount}`
					: ""
			}`,
		});
	} else {
		lines.push({
			keys: ["cashback"],
			label: "Recompensa",
			value: `Cashback ${percent(reward.rate)}${reward.assetCode ? ` em ${reward.assetCode}` : ""}`,
		});
	}
	if (reward.yieldPeriod !== null)
		lines.push({
			keys: ["cashback"],
			label: "Rendimento da recompensa",
			value: `${percent(reward.yieldReferencePercentage ?? 0)} de ${percent(reward.yieldReferenceRate ?? 0)} ${
				reward.yieldPeriod === "YEARLY" ? "ao ano" : "ao mês"
			}`,
		});
	return lines;
}

const NOT_SET = "Não informado";

function describeInvoiceRules(rules: InstitutionInvoiceRules): RuleLine[] {
	const closing = rules.creditStatementClosingInclusive;
	const remainder = rules.creditInstallmentRemainderOnFirst;
	return [
		{
			keys: ["creditStatementClosingInclusive"],
			label: "Fechamento da fatura",
			value: closing == null ? NOT_SET : closing ? "Inclusivo" : "Exclusivo",
		},
		{
			keys: ["creditInstallmentRemainderOnFirst"],
			label: "Resto das parcelas",
			value:
				remainder == null
					? NOT_SET
					: remainder
						? "Concentrado na primeira parcela"
						: "Distribuído entre as parcelas",
		},
		{
			keys: ["creditRefundSameStatementPolicy"],
			label: "Reembolso na mesma fatura",
			value: refundPolicyLabel(rules.creditRefundSameStatementPolicy),
		},
		{
			keys: ["creditRefundLaterStatementPolicy"],
			label: "Reembolso em outra fatura",
			value: refundPolicyLabel(rules.creditRefundLaterStatementPolicy),
		},
	];
}

/** Every rule in effect for a profile, marking the ones that follow the institution. */
export function describeProfileRules(
	institution: (InstitutionInvoiceRules & { creditCardRules?: InstitutionCardRules | null }) | undefined,
	rules: InstitutionProfileRules | null | undefined,
): RuleLine[] {
	return [
		...describeInvoiceRules({ ...institution, ...rules }),
		...describeCardRules(mergeProfileRules(institution?.creditCardRules, rules)),
	].map(line =>
		line.keys.some(key => rules?.[key] !== undefined)
			? line
			: { ...line, value: `${line.value} (padrão da instituição)` },
	);
}

/** One-line summary of the invoice rules. */
export const invoiceRulesSummary = (rules: InstitutionInvoiceRules) =>
	describeInvoiceRules(rules)
		.map(line => `${line.label}: ${line.value.toLowerCase()}`)
		.join(" - ");

/** The card's own reward in one line. */
export const cardRewardSummary = (rules: InstitutionCardRules | null | undefined) =>
	describeCardRules(rules).find(line => line.label === "Recompensa")?.value ?? "Nenhuma";

/** One-line summary of the most relevant parts of card rules. */
export function cardRulesSummary(rules: InstitutionCardRules | null | undefined) {
	const lines = describeCardRules(rules);
	const reward = cardRewardSummary(rules);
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
