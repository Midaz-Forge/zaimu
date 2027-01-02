import { describe, expect, test } from "bun:test";
import type { CashbackRule } from "@zaimu/finance/cashback-rules";
import { defaultCardRules, withCardRule } from "@zaimu/finance/institution-card-rules";
import {
	institutionCardRulesSummary,
	institutionCashbackSummary,
	institutionInvoiceSummary,
	institutionLoanSummary,
	profileCardRulesSummary,
	profileCashbackSummary,
	profileInvoiceSummary,
	profileLoanSummary,
} from "./card-rules-summary";

const reward = {
	conversionAmount: null,
	conversionPoints: null,
	kind: "POINTS" as const,
	rate: 1.5,
};
const cashbackRule: CashbackRule = {
	cumulative: false,
	destinationType: "CASH",
	estimatedDays: null,
	id: "a",
	name: "Mercado Livre",
	paymentScope: "ANY",
	rate: 3,
	stores: [],
};

describe("profile section summaries", () => {
	test("show nothing while every rule follows the institution", () => {
		expect(profileInvoiceSummary(null)).toBeUndefined();
		expect(profileCardRulesSummary(null)).toBeUndefined();
		expect(profileCashbackSummary(null)).toBeUndefined();
		expect(profileLoanSummary(null)).toBeUndefined();
	});

	test("show only the invoice rules the profile changes", () => {
		expect(
			profileInvoiceSummary({
				creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS",
				creditStatementClosingInclusive: false,
			}),
		).toBe("Fechamento da fatura: exclusivo · Reembolso na mesma fatura: manter parcelas futuras");
		expect(profileInvoiceSummary({ creditRefundLaterStatementPolicy: null })).toBe(
			"Reembolso em outra fatura: sem regra fixa (começa em manter parcelas futuras)",
		);
	});

	test("show only the card rules the profile changes", () => {
		expect(profileCardRulesSummary({ transitionMode: "EXTRA_CYCLE" })).toBe(
			"Troca do vencimento: permite ciclo extra no mesmo mês",
		);
		expect(profileCardRulesSummary({ cashback: reward })).toBe(
			"Recompensa: pontos - 1,5 a cada 100 na moeda do cartão",
		);
		expect(profileCardRulesSummary({ cashback: null })).toBe("Recompensa: nenhuma");
	});

	test("show the cashback rules only when the profile has its own list", () => {
		expect(profileCashbackSummary({ cashbackRules: [] })).toBe("Cashback: nenhuma regra");
		expect(profileCashbackSummary({ cashbackRules: [cashbackRule] })).toContain(
			"Cashback (Mercado Livre): 3%",
		);
		expect(profileCashbackSummary({ cashbackYield: { fixedRate: 5, period: "MONTHLY" } })).toContain(
			"Rendimento do cashback: 5% ao mês",
		);
		expect(profileCashbackSummary({ cashbackYield: { fixedRate: 5, period: "MONTHLY" } })).not.toContain(
			"Cashback:",
		);
	});

	test("a rule without a currency follows the account that receives the cashback", () => {
		expect(profileCashbackSummary({ cashbackRules: [cashbackRule] })).toContain(
			"em moeda da conta de destino",
		);
		expect(profileCashbackSummary({ cashbackRules: [{ ...cashbackRule, assetCode: "USD" }] })).toContain(
			"em usd",
		);
	});

	test("show only the loan conventions the profile changes", () => {
		expect(profileLoanSummary({ loan: { dayCount: "ACTUAL_30" } })).toBe(
			"Contagem dos juros: dias corridos (dias ÷ 30)",
		);
		expect(profileLoanSummary({ loan: null })).toBe(
			"Empréstimos: sem regra fixa (começa em mensal (meses cheios))",
		);
		expect(profileLoanSummary({ loanPaymentSameInstitution: true })).toBe(
			"Pagamento só por contas da própria instituição: sim",
		);
	});
});

describe("institution section summaries", () => {
	test("show nothing for rules left at their defaults", () => {
		expect(institutionInvoiceSummary({})).toBeUndefined();
		expect(institutionCardRulesSummary(defaultCardRules)).toBeUndefined();
		expect(institutionCashbackSummary(defaultCardRules)).toBeUndefined();
		expect(institutionLoanSummary(defaultCardRules)).toBeUndefined();
	});

	test("show only the rules the institution defines", () => {
		expect(
			institutionInvoiceSummary({
				creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS",
				creditStatementClosingInclusive: null,
			}),
		).toBe("Reembolso na mesma fatura: manter parcelas futuras");
		expect(institutionCardRulesSummary({ ...defaultCardRules, cardNetwork: "VISA" })).toBe(
			"Bandeira padrão: visa",
		);
		expect(institutionCardRulesSummary({ ...defaultCardRules, cardTiers: ["Gold", "Black"] })).toBe(
			"Níveis de cartão: gold, black",
		);
		expect(institutionCardRulesSummary(withCardRule(defaultCardRules, "workingDueDate", false))).toBe(
			"Vencimento em dia útil: não",
		);
		expect(institutionCashbackSummary({ ...defaultCardRules, cashbackRules: [cashbackRule] })).toContain(
			"Cashback (Mercado Livre): 3%",
		);
		expect(
			institutionLoanSummary({
				...defaultCardRules,
				loan: { dayCount: "ACTUAL_30", quoteRounding: "TOTAL", workingDueDate: true },
			}),
		).toBe(
			"Contagem dos juros: dias corridos (dias ÷ 30) · Vencimento em dia útil: sim · Arredondamento da antecipação: somente no total",
		);
	});
});
