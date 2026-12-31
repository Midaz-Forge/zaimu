import { expect, test } from "bun:test";
import {
	createLoanContract,
	editLoanContractTerms,
	outstandingLoanSchedule,
	recordLoanPayment,
} from "@zaimu/finance/loan-contract";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { LoanContractRules } from "./LoanContractRules";

const terms = {
	amortization: "PRICE" as const,
	charges: [{ amount: 25, financed: false, name: "Seguro", recurring: true }],
	currency: "BRL",
	discount: "PRESENT_VALUE" as const,
	firstDueDate: "2026-05-10",
	graceInterest: "PAY" as const,
	graceMonths: 0,
	lateFinePercent: 2,
	lateMonthlyPercent: 1,
	principalAmount: 21171.95,
	rate: { fixedPeriod: "MONTHLY" as const, fixedRate: 1.4 },
	startDate: "2026-04-06",
	totalInstallments: 85,
};

test("references the rules the contract was signed with", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<LoanContractRules book={createLoanContract("loan", "bank", terms)} />
		</TooltipProvider>,
	);
	expect(html).toContain("Regras do contrato");
	expect(html).toContain("21.171,95");
	expect(html).toContain("PRICE - prestação fixa");
	expect(html).toContain("1,4% ao mês");
	expect(html).toContain("06/04/2026");
	expect(html).toContain("10/05/2026");
	expect(html).toContain("Multa 2% - juros 1% ao mês");
	expect(html).toContain("Seguro - R$\u00a025,00 (por parcela)");
});

test("a correction to the contract rules updates what it references while keeping the contracted scope", () => {
	const base = createLoanContract("loan", "bank", terms);
	const row = outstandingLoanSchedule(base)[0]!;
	const paid = recordLoanPayment(base, {
		accountAmount: null,
		accountCurrency: null,
		accountId: null,
		amount: row.principal + row.interest + row.charges,
		date: "2026-05-10",
		expectedRevision: 1,
		id: "p1",
	});
	const remaining = outstandingLoanSchedule(paid);
	const edited = editLoanContractTerms(
		paid,
		{
			...terms,
			firstDueDate: remaining[0]!.dueDate,
			principalAmount: remaining.reduce((sum, item) => sum + item.principal, 0),
			rate: { ...terms.rate, fixedRate: 1.8 },
			startDate: "2026-05-10",
			totalInstallments: remaining.length,
		},
		"2026-06-10",
	);
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<LoanContractRules book={edited} />
		</TooltipProvider>,
	);
	expect(html).toContain("21.171,95");
	expect(html).toContain("1,8% ao mês");
	expect(html).toContain("06/04/2026");
	expect(html).toContain("85 parcelas");
});
