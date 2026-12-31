import {
	contractedLoanTerms,
	type LoanContractBook,
	loanContractSummary,
} from "@zaimu/finance/loan-contract";
import { FormSection } from "@/components/ui/FormSection";
import { formatLocalDate } from "@/lib/date";
import { formatCurrency, formatPercent } from "./loan-format";

const amortizations: Record<string, string> = {
	MANUAL: "Cronograma manual",
	PRICE: "PRICE - prestação fixa",
	SAC: "SAC - amortização constante",
};

function rateText(terms: ReturnType<typeof contractedLoanTerms>): string {
	const currency = terms.currency;
	const parts = [
		terms.rate.indicator
			? `${formatPercent(terms.rate.percentage ?? 100, currency)} do ${terms.rate.indicator}`
			: null,
		terms.rate.fixedRate
			? `${formatPercent(terms.rate.fixedRate, currency)} ${
					terms.rate.fixedPeriod === "YEARLY" ? "ao ano" : "ao mês"
				}`
			: null,
	].filter(Boolean);
	const extras = [
		terms.rate.indicator && terms.rate.lagMonths
			? `defasagem de ${terms.rate.lagMonths} ${terms.rate.lagMonths === 1 ? "mês" : "meses"}`
			: null,
		terms.rate.negativeFloor ? "correção negativa limitada a zero" : null,
	].filter(Boolean);
	return [parts.join(" + ") || "Sem juros", ...extras].join(" - ");
}

function Rule({ label, value }: { label: string; value: string }) {
	return (
		<div className="min-w-0">
			<dt className="text-muted-foreground text-xs">{label}</dt>
			<dd className="m-0 break-words">{value}</dd>
		</div>
	);
}

/** The conditions the contract was signed with: they only change through renegotiation or portability. */
export function LoanContractRules({ book }: { book: LoanContractBook }) {
	const terms = contractedLoanTerms(book);
	const totalInstallments = loanContractSummary(book).totalInstallments;
	const grace = terms.graceMonths
		? `${terms.graceMonths} ${terms.graceMonths === 1 ? "mês" : "meses"} - juros ${
				terms.graceInterest === "CAPITALIZE" ? "capitalizados" : "pagos"
			}`
		: "Sem carência";
	const charges = terms.charges.length
		? terms.charges
				.map(
					row =>
						`${row.name} - ${formatCurrency(row.amount, terms.currency)}${
							row.financed ? " (financiado)" : ""
						}${row.recurring ? " (por parcela)" : ""}`,
				)
				.join("; ")
		: "Nenhum";
	const lateFees = `Multa ${formatPercent(terms.lateFinePercent, terms.currency)} - juros ${formatPercent(
		terms.lateMonthlyPercent,
		terms.currency,
	)} ao mês`;
	return (
		<FormSection
			summary={`${formatCurrency(terms.principalAmount, terms.currency)} | ${terms.amortization} | ${totalInstallments} parcelas`}
			title="Regras do contrato"
		>
			<dl className="m-0 grid min-w-0 gap-3 text-sm sm:grid-cols-2">
				<Rule label="Principal" value={formatCurrency(terms.principalAmount, terms.currency)} />
				<Rule label="Parcelas" value={String(totalInstallments)} />
				{terms.nominalInstallment !== undefined && (
					<Rule
						label="Parcela contratual"
						value={formatCurrency(terms.nominalInstallment, terms.currency)}
					/>
				)}
				<Rule label="Amortização" value={amortizations[terms.amortization] ?? terms.amortization} />
				<Rule label="Juros e correção" value={rateText(terms)} />
				<Rule label="Início" value={formatLocalDate(terms.startDate)} />
				<Rule label="Primeiro vencimento" value={formatLocalDate(terms.firstDueDate)} />
				<Rule
					label="Contagem dos juros"
					value={
						terms.dayCount === "ACTUAL_30" ? "Dias corridos (dias ÷ 30)" : "Mensal (meses cheios)"
					}
				/>
				<Rule
					label="Vencimento em fim de semana"
					value={terms.workingDueDate ? "Vai para a segunda-feira" : "Data original"}
				/>
				<Rule label="Carência" value={grace} />
				<Rule label="Atraso" value={lateFees} />
				<Rule
					label="Antecipação"
					value={
						terms.discount === "PRESENT_VALUE"
							? "Desconto pelo valor presente"
							: "Sem desconto automático"
					}
				/>
				{terms.discount === "PRESENT_VALUE" && (
					<Rule
						label="Arredondamento da antecipação"
						value={terms.quoteRounding === "TOTAL" ? "Somente no total" : "Por parcela"}
					/>
				)}
				<Rule label="Encargos" value={charges} />
			</dl>
		</FormSection>
	);
}
