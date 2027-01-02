import type { CashbackDestinationType, CashbackPaymentScope } from "@zaimu/finance/cashback-rules";
import {
	type InstitutionCardRules,
	type InstitutionInvoiceRules,
	type InstitutionProfileRules,
	isRuleDefined,
	mergeProfileRules,
} from "@zaimu/finance/institution-card-rules";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { formatAssetAmount } from "@/lib/format-currency";
import { refundPolicyLabel } from "@/lib/refund-policies";

export interface RuleLine {
	/** Rules the line shows: a profile changing none of them follows the institution. */
	keys: (keyof InstitutionProfileRules)[];
	label: string;
	value: string;
}

/** Marks a value that only follows the default, so it never reads as a known rule. */
export const defaultValue = (value: string) => `${value} (padrão)`;

/** Marks the lines nobody informed for the institution; the loan line marks its own default. */
const markDefaults = (
	lines: RuleLine[],
	rules: (Partial<InstitutionCardRules> & InstitutionInvoiceRules) | null | undefined,
) =>
	lines.map(line =>
		line.keys.some(key => key === "loan" || isRuleDefined(rules, key))
			? line
			: { ...line, value: defaultValue(line.value) },
	);

/** Card rules of an institution, telling the known ones from the ones that follow the default. */
export const describeInstitutionCardRules = (rules: InstitutionCardRules | null | undefined) =>
	markDefaults(describeCardRules(rules), rules);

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
			keys: ["cardTiers"],
			label: "Níveis de cartão",
			value: rules?.cardTiers?.length ? rules.cardTiers.join(", ") : "Nenhum",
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
				...(rule.tags?.length ? [`tags: ${rule.tags.join(", ")}`] : []),
				...(rule.cardTiers?.length ? [`níveis: ${rule.cardTiers.join(", ")}`] : []),
				cashbackScopeLabels[rule.paymentScope],
				`${cashbackDestinationLabels[rule.destinationType]} em ${rule.assetCode ?? "moeda da compra"}${
					rule.restrictedStore ? ` (restrita a ${rule.restrictedStore})` : ""
				}`,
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
			value: `Pontos - ${String(reward.rate).replace(".", ",")} a cada ${
				reward.spendAmount && reward.spendCurrency
					? formatAssetAmount(String(reward.spendAmount), reward.spendCurrency)
					: "100 na moeda do cartão"
			}${
				reward.conversionPoints !== null
					? `, ${reward.conversionPoints} pontos valem ${
							reward.conversionCurrency
								? formatAssetAmount(
										String(reward.conversionAmount),
										reward.conversionCurrency,
									)
								: reward.conversionAmount
						}`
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

function describeInvoiceRules(rules: InstitutionInvoiceRules): RuleLine[] {
	const closing = rules.creditStatementClosingInclusive;
	const remainder = rules.creditInstallmentRemainderOnFirst;
	return [
		{
			keys: ["creditStatementClosingInclusive"],
			label: "Fechamento da fatura",
			value: closing ? "Inclusivo" : "Exclusivo",
		},
		{
			keys: ["creditInstallmentRemainderOnFirst"],
			label: "Resto das parcelas",
			value: remainder ? "Concentrado na primeira parcela" : "Distribuído entre as parcelas",
		},
		{
			keys: ["creditRefundSameStatementPolicy"],
			label: "Reembolso na mesma fatura",
			value: refundPolicyLabel(
				"creditRefundSameStatementPolicy",
				rules.creditRefundSameStatementPolicy,
			),
		},
		{
			keys: ["creditRefundLaterStatementPolicy"],
			label: "Reembolso em outra fatura",
			value: refundPolicyLabel(
				"creditRefundLaterStatementPolicy",
				rules.creditRefundLaterStatementPolicy,
			),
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
	].map(line => {
		if (!line.keys.some(key => rules?.[key] !== undefined))
			return { ...line, value: `${line.value.replace(" (padrão)", "")} (padrão da instituição)` };
		// A refund rule the profile drops falls back to the default instead of a known rule.
		return line.keys.some(key => key.startsWith("creditRefund") && rules?.[key] === null)
			? { ...line, value: defaultValue(line.value) }
			: line;
	});
}

const linesSummary = (lines: RuleLine[]) =>
	lines.map(line => `${line.label}: ${line.value.toLowerCase()}`).join(" - ");

/** One-line summary of the invoice rules. */
export const invoiceRulesSummary = (rules: InstitutionInvoiceRules) =>
	linesSummary(describeInvoiceRules(rules));

/** Invoice rules of an institution in one line, telling the known ones from the defaults. */
export const institutionInvoiceSummary = (rules: InstitutionInvoiceRules) =>
	linesSummary(markDefaults(describeInvoiceRules(rules), rules));

/** The card's own reward in one line. */
export const cardRewardSummary = (rules: InstitutionCardRules | null | undefined) =>
	describeCardRules(rules).find(line => line.label === "Recompensa")?.value ?? "Nenhuma";

/** One-line summary of the most relevant parts of card rules. */
export function cardRulesSummary(
	rules: InstitutionCardRules | null | undefined,
	lines = describeCardRules(rules),
) {
	const reward = lines.find(line => line.label === "Recompensa")!.value;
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
	if (!loan) return `${defaultValue("Meses cheios")}${payment}`;
	return `${loan.dayCount === "ACTUAL_30" ? "Dias corridos (dias ÷ 30)" : "Meses cheios"}${
		loan.workingDueDate ? ", vencimento em dia útil" : ""
	}${loan.quoteRounding === "TOTAL" ? ", antecipação arredondada no total" : ""}${payment}`;
}
