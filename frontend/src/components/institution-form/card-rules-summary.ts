import type { CashbackDestinationType, CashbackPaymentScope } from "@zaimu/finance/cashback-rules";
import {
	type CashbackYield,
	defaultLoanRules,
	type InstitutionCardRules,
	type InstitutionInvoiceRules,
	type InstitutionLoanRules,
	type InstitutionProfileRules,
	isRuleDefined,
	mergeProfileRules,
} from "@zaimu/finance/institution-card-rules";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";
import { formatAssetAmount } from "@/lib/format-currency";
import { refundPolicyLabel } from "@/lib/refund-policies";
import { DAY_COUNT_OPTIONS, optionLabel, QUOTE_ROUNDING_OPTIONS } from "./rule-options";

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

/** Global yield summary, or no yield. */
export const cashbackYieldSummary = (value: CashbackYield | null | undefined) =>
	value
		? `${percent(value.fixedRate)} ${value.period === "YEARLY" ? "ao ano" : "ao mês"}`
		: "Sem rendimento";

const rewardLines = (reward: InstitutionCardRules["cashback"]): { label: string; value: string }[] => {
	if (!reward) return [{ label: "Recompensa", value: "Nenhuma" }];
	return [
		{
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
		},
	];
};

const cashbackRuleValue = (rule: NonNullable<InstitutionCardRules["cashbackRules"]>[number]) =>
	[
		`${percent(rule.rate)}${
			rule.internationalRate !== undefined
				? ` nacional, ${percent(rule.internationalRate)} internacional`
				: ""
		}${rule.cumulative ? " acumulativo" : ""}`,
		rule.stores.length ? rule.stores.join(", ") : "todas as lojas",
		...(rule.tags?.length ? [`tags: ${rule.tags.join(", ")}`] : []),
		...(rule.cardTiers?.length ? [`níveis: ${rule.cardTiers.join(", ")}`] : []),
		cashbackScopeLabels[rule.paymentScope],
		`${cashbackDestinationLabels[rule.destinationType]} em ${rule.assetCode ?? "moeda da conta de destino"}${
			rule.restrictedStore ? ` (restrita a ${rule.restrictedStore})` : ""
		}`,
		rule.estimatedDays === null ? "na hora" : `em ${rule.estimatedDays} dias, após confirmação`,
	].join(" - ");

/** Readable label/value lines of card rules, used by the form summary and the review diff. */
export function describeCardRules(rules: InstitutionCardRules | null | undefined): RuleLine[] {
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
			keys: ["cashbackYield"],
			label: "Rendimento do cashback",
			value: cashbackYieldSummary(rules?.cashbackYield),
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
			value: cashbackRuleValue(rule),
		});
	for (const line of rewardLines(rules?.cashback ?? null)) lines.push({ keys: ["cashback"], ...line });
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

interface RuleChange {
	label: string;
	value: string;
}

/** Collapsed summary of only the changed rules; nothing while every rule follows the default. */
const joinChanges = (changes: RuleChange[]) =>
	changes.length
		? changes.map(({ label, value }) => `${label}: ${value.toLowerCase()}`).join(" · ")
		: undefined;

const invoiceChanges = (
	rules: Partial<InstitutionInvoiceRules>,
	changed: (key: keyof InstitutionInvoiceRules) => boolean,
): RuleChange[] => {
	const changes: RuleChange[] = [];
	if (changed("creditStatementClosingInclusive"))
		changes.push({
			label: "Fechamento da fatura",
			value: rules.creditStatementClosingInclusive ? "Inclusivo" : "Exclusivo",
		});
	if (changed("creditInstallmentRemainderOnFirst"))
		changes.push({
			label: "Resto das parcelas",
			value: rules.creditInstallmentRemainderOnFirst
				? "Concentrado na primeira parcela"
				: "Distribuído entre as parcelas",
		});
	for (const [key, label] of [
		["creditRefundSameStatementPolicy", "Reembolso na mesma fatura"],
		["creditRefundLaterStatementPolicy", "Reembolso em outra fatura"],
	] as const) {
		if (!changed(key)) continue;
		const value = rules[key];
		changes.push({
			label,
			value:
				value === null
					? `Sem regra fixa (começa em ${refundPolicyLabel(key, null).toLowerCase()})`
					: refundPolicyLabel(key, value),
		});
	}
	return changes;
};

const loanChanges = (loan: Partial<InstitutionLoanRules> | null | undefined): RuleChange[] => {
	if (loan === null)
		return [
			{
				label: "Empréstimos",
				value: `Sem regra fixa (começa em ${optionLabel(DAY_COUNT_OPTIONS, defaultLoanRules.dayCount).toLowerCase()})`,
			},
		];
	if (!loan) return [];
	const changes: RuleChange[] = [];
	if (loan.dayCount !== undefined)
		changes.push({ label: "Contagem dos juros", value: optionLabel(DAY_COUNT_OPTIONS, loan.dayCount) });
	if (loan.workingDueDate !== undefined)
		changes.push({ label: "Vencimento em dia útil", value: loan.workingDueDate ? "Sim" : "Não" });
	if (loan.quoteRounding !== undefined)
		changes.push({
			label: "Arredondamento da antecipação",
			value: optionLabel(QUOTE_ROUNDING_OPTIONS, loan.quoteRounding),
		});
	return changes;
};

const cardChanges = (
	rules: Partial<InstitutionProfileRules>,
	changed: (key: keyof InstitutionProfileRules) => boolean,
): RuleChange[] => {
	const changes: RuleChange[] = [];
	if (changed("cardNetwork"))
		changes.push({
			label: "Bandeira padrão",
			value: rules.cardNetwork ? CARD_NETWORK_LABELS[rules.cardNetwork] : "Nenhuma",
		});
	if (changed("cardTiers"))
		changes.push({
			label: "Níveis de cartão",
			value: rules.cardTiers?.length ? rules.cardTiers.join(", ") : "Nenhum",
		});
	if (changed("transitionMode"))
		changes.push({
			label: "Troca do vencimento",
			value:
				rules.transitionMode === "EXTRA_CYCLE"
					? "Permite ciclo extra no mesmo mês"
					: "Aplica no próximo ciclo mensal",
		});
	if (changed("installmentMode"))
		changes.push({
			label: "Parcelas após troca do vencimento",
			value: rules.installmentMode === "PER_CYCLE" ? "Uma parcela por ciclo" : "Uma parcela por mês",
		});
	if (changed("workingDueDate"))
		changes.push({ label: "Vencimento em dia útil", value: rules.workingDueDate ? "Sim" : "Não" });
	if (changed("cashback")) changes.push(...rewardLines(rules.cashback ?? null));
	if (changed("cashbackYield"))
		changes.push({
			label: "Rendimento do cashback",
			value: cashbackYieldSummary(rules.cashbackYield),
		});
	if (changed("cashbackRules")) {
		const list = rules.cashbackRules ?? [];
		changes.push(
			...(list.length
				? list.map(rule => ({
						label: `Cashback (${rule.name || "sem nome"})`,
						value: cashbackRuleValue(rule),
					}))
				: [{ label: "Cashback", value: "Nenhuma regra" }]),
		);
	}
	if (changed("loan")) changes.push(...loanChanges(rules.loan));
	if (changed("loanPaymentSameInstitution"))
		changes.push({
			label: "Pagamento só por contas da própria instituição",
			value: rules.loanPaymentSameInstitution ? "Sim" : "Não",
		});
	return changes;
};

const INVOICE_KEYS: (keyof InstitutionProfileRules)[] = [
	"creditStatementClosingInclusive",
	"creditInstallmentRemainderOnFirst",
	"creditRefundSameStatementPolicy",
	"creditRefundLaterStatementPolicy",
];
const CARD_KEYS: (keyof InstitutionProfileRules)[] = [
	"cardNetwork",
	"cardTiers",
	"transitionMode",
	"installmentMode",
	"workingDueDate",
	"cashback",
];
const CASHBACK_KEYS: (keyof InstitutionProfileRules)[] = ["cashbackRules", "cashbackYield"];
const LOAN_KEYS: (keyof InstitutionProfileRules)[] = ["loan", "loanPaymentSameInstitution"];

const hasProfileOverride = (
	rules: InstitutionProfileRules | null | undefined,
	key: keyof InstitutionProfileRules,
) => rules?.[key] !== undefined;

const onlyKeys =
	(keys: (keyof InstitutionProfileRules)[], changed: (key: keyof InstitutionProfileRules) => boolean) =>
	(key: keyof InstitutionProfileRules) =>
		keys.includes(key) && changed(key);

/** Invoice rules a profile changes; `undefined` while every rule follows the institution. */
export const profileInvoiceSummary = (rules: InstitutionProfileRules | null | undefined) =>
	joinChanges(
		invoiceChanges(
			rules ?? {},
			onlyKeys(INVOICE_KEYS, key => hasProfileOverride(rules, key)),
		),
	);

/** Invoice rules an institution defines; `undefined` while every rule follows the default. */
export const institutionInvoiceSummary = (rules: InstitutionInvoiceRules) =>
	joinChanges(invoiceChanges(rules, key => rules[key] != null));

/** Card rules a profile changes; `undefined` while every rule follows the institution. */
export const profileCardRulesSummary = (rules: InstitutionProfileRules | null | undefined) =>
	joinChanges(
		cardChanges(
			rules ?? {},
			onlyKeys(CARD_KEYS, key => hasProfileOverride(rules, key)),
		),
	);

/** Cashback rules a profile changes; `undefined` while it follows the institution. */
export const profileCashbackSummary = (rules: InstitutionProfileRules | null | undefined) =>
	joinChanges(
		cardChanges(
			rules ?? {},
			onlyKeys(CASHBACK_KEYS, key => hasProfileOverride(rules, key)),
		),
	);

/** Loan conventions a profile changes; `undefined` while every rule follows the institution. */
export const profileLoanSummary = (rules: InstitutionProfileRules | null | undefined) =>
	joinChanges(
		cardChanges(
			rules ?? {},
			onlyKeys(LOAN_KEYS, key => hasProfileOverride(rules, key)),
		),
	);

/** Card rules an institution defines; `undefined` while every rule follows the default. */
export const institutionCardRulesSummary = (rules: InstitutionCardRules) =>
	joinChanges(
		cardChanges(
			rules,
			onlyKeys(CARD_KEYS, key => isRuleDefined(rules, key)),
		),
	);

/** Cashback rules an institution defines; `undefined` while it has none. */
export const institutionCashbackSummary = (rules: InstitutionCardRules) =>
	joinChanges(
		cardChanges(
			rules,
			onlyKeys(CASHBACK_KEYS, key => isRuleDefined(rules, key)),
		),
	);

/** Loan conventions an institution defines; `undefined` while every rule follows the default. */
export const institutionLoanSummary = (rules: InstitutionCardRules) =>
	joinChanges(
		cardChanges(
			rules,
			onlyKeys(LOAN_KEYS, key => isRuleDefined(rules, key)),
		),
	);

/** The card's own reward in one line. */
export const cardRewardSummary = (rules: InstitutionCardRules | null | undefined) =>
	describeCardRules(rules).find(line => line.label === "Recompensa")?.value ?? "Nenhuma";

/** One-line summary of the cashback rules by store and payment method. */
export function cashbackRulesSummary(rules: InstitutionCardRules | null | undefined) {
	const list = rules?.cashbackRules ?? [];
	return list.length
		? list
				.map(
					rule =>
						`${rule.name || "Sem nome"} ${percent(rule.rate)}${
							rule.internationalRate !== undefined
								? ` (${percent(rule.internationalRate)} internacional)`
								: ""
						}`,
				)
				.join(", ")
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
