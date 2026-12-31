import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { CardCalendarTransitionFields } from "./CardCalendarTransitionFields";

const value = {
	dueDay: 24,
	effectiveDate: "2024-10-02",
	firstDueDate: "2024-10-24",
	firstStatementDate: "2024-10-17",
	installmentMode: "PER_CYCLE" as const,
	statementDay: 17,
	transitionMode: "EXTRA_CYCLE" as const,
	workingDueDate: true,
};

test("transition fields show dated preview and explicit installment policy", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<CardCalendarTransitionFields
				correction={false}
				onChange={() => undefined}
				onCorrectionChange={() => undefined}
				value={value}
			/>
		</TooltipProvider>,
	);
	expect(html).toContain("Não gerar nova fatura");
	expect(html).toContain('type="checkbox"');
	expect(html).toContain("Vigência");
	expect(html).toContain("Primeiro fechamento");
	expect(html).toContain("Uma parcela por ciclo");
	expect(html).toContain("24/10/2024");
	expect(html).toContain("25/11/2024");
});

test("checking no new statement hides transition dates and explains the fix", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<CardCalendarTransitionFields
				correction
				onChange={() => undefined}
				onCorrectionChange={() => undefined}
				value={value}
			/>
		</TooltipProvider>,
	);
	expect(html).toContain("Não gerar nova fatura");
	expect(html).toContain("sem criar nova fatura");
	expect(html).not.toContain("Vigência");
	expect(html).not.toContain("Primeiro fechamento");
	expect(html).not.toContain("Próximas faturas");
});
