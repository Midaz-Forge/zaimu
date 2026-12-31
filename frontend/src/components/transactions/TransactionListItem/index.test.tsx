import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { TransactionListItem } from ".";

const purchase = {
	amount: "39.73",
	bookingCurrency: "BRL",
	currency: "USD",
	date: "2026-03-30T00:00:00.000Z",
	description: "Stary Pte. Ltd.",
	exchangeRate: 5.445,
	fees: [{ amount: 1.34, name: "IOF", type: "FIXED" }],
	id: "purchase-id",
	originalAmount: 7.05,
	originName: "Cartão Amor",
	source: "CREDIT_CARD",
	sourceName: "Cartão Amor",
	type: "EXPENSE",
} as unknown as Transaction;

const renderRow = (transaction: Transaction, layout: "default" | "statement" = "default") =>
	renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<TooltipProvider>
				<TransactionListItem layout={layout} transaction={transaction} />
			</TooltipProvider>
		</QueryClientProvider>,
	);

test("fees without an asset use the card currency on foreign-currency purchases", () => {
	for (const layout of ["default", "statement"] as const) {
		const html = renderRow(purchase, layout);
		expect(html).toContain("IOF: R$");
		expect(html).not.toContain("IOF: $");
	}
});

test("fees without an asset keep the transaction currency on regular transactions", () => {
	const html = renderRow({
		...purchase,
		fees: [{ amount: 1.34, name: "Tarifa", type: "FIXED" }],
		source: "FINANCIAL_ACCOUNT",
	} as unknown as Transaction);
	expect(html).toContain("Tarifa: $");
});
