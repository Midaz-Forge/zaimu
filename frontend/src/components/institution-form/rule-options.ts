import type { InstitutionCardRules, InstitutionLoanRules } from "@zaimu/finance/institution-card-rules";

/** Choices of each rule, shared by the institution form and the profile selectors. */
export const CLOSING_OPTIONS = [
	{ label: "Exclusiva - compras do dia entram na próxima fatura", value: false },
	{ label: "Inclusiva - compras do dia entram na fatura atual", value: true },
];
export const REMAINDER_OPTIONS = [
	{ label: "Distribuído entre as parcelas", value: false },
	{ label: "Concentrado na primeira parcela", value: true },
];
export const TRANSITION_OPTIONS: {
	label: string;
	value: NonNullable<InstitutionCardRules["transitionMode"]>;
}[] = [
	{ label: "Aplicar no próximo ciclo mensal", value: "NEXT_CYCLE" },
	{ label: "Permitir ciclo extra no mesmo mês", value: "EXTRA_CYCLE" },
];
export const INSTALLMENT_OPTIONS: {
	label: string;
	value: NonNullable<InstitutionCardRules["installmentMode"]>;
}[] = [
	{ label: "Uma parcela por mês", value: "PER_MONTH" },
	{ label: "Uma parcela por ciclo", value: "PER_CYCLE" },
];
export const DAY_COUNT_OPTIONS: { label: string; value: InstitutionLoanRules["dayCount"] }[] = [
	{ label: "Mensal (meses cheios)", value: "MONTHLY" },
	{ label: "Dias corridos (dias ÷ 30)", value: "ACTUAL_30" },
];
export const QUOTE_ROUNDING_OPTIONS: {
	label: string;
	value: NonNullable<InstitutionLoanRules["quoteRounding"]>;
}[] = [
	{ label: "Por parcela", value: "PER_INSTALLMENT" },
	{ label: "Somente no total", value: "TOTAL" },
];
export const YES_NO_OPTIONS = [
	{ label: "Sim", value: true },
	{ label: "Não", value: false },
];

/** Label of the option holding a value, for `inherited`. */
export const optionLabel = <Value>(options: { label: string; value: Value }[], value: Value) =>
	options.find(option => option.value === value)?.label ?? "Não definido";
