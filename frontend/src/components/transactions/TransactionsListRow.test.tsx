import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { TransactionsListRow } from "./TransactionsListRow";

const transaction = {
	amount: 3.82,
	bookingCurrency: "BRL",
	createdAt: "2026-12-31T12:00:00.000Z",
	currency: "BRL",
	date: "2026-12-31",
	description: "Cashback - Novo Atacarejo",
	destinationFinancialAccountId: "reward",
	id: "cashback:card:purchase",
	rewardKind: "CARD",
	source: "FINANCIAL_ACCOUNT",
	type: "INCOME",
} as Transaction;

const renderRow = (row: Transaction) =>
	renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<TooltipProvider>
				<TransactionsListRow
					deleting={false}
					onDeleteTransaction={() => {}}
					onEditTransaction={() => {}}
					transaction={row}
				/>
			</TooltipProvider>
		</QueryClientProvider>,
	);

test("reward ledger rows are read-only and keep no edit or delete actions", () => {
	const html = renderRow(transaction);
	expect(html).toContain("Cashback - Novo Atacarejo");
	expect(html).not.toContain('aria-label="Editar"');
	expect(html).not.toContain('aria-label="Excluir"');
});

test("ordinary transactions keep their edit and delete actions", () => {
	const html = renderRow({ ...transaction, id: "transaction", rewardKind: undefined });
	expect(html).toContain('aria-label="Editar"');
	expect(html).toContain('aria-label="Excluir"');
});

test("a mirrored debt share row offers edit but never delete", () => {
	const html = renderRow({
		...transaction,
		amount: 40,
		createdByName: "Ana Souza",
		createdByUserId: "ana",
		debtShare: {
			amount: 40,
			eventId: "event",
			mirror: true,
			ownerId: "ana",
			ownerName: "Ana Souza",
			sourceId: "source",
			sourceType: "TRANSACTION",
			tags: ["Painho"],
		},
		debtSplitSummary: { ownerAmount: 0, participants: [{ amount: 40, debtPersonName: "Ana Souza" }] },
		description: "Compra rateada",
		id: "event",
		rewardKind: undefined,
		source: "FINANCIAL_ACCOUNT",
		tags: ["Painho"],
		type: "EXPENSE",
	});
	expect(html).toContain("Compra rateada");
	expect(html).toContain("Dívida");
	expect(html).toContain("Ana Souza");
	expect(html).toContain('aria-label="Editar"');
	expect(html).not.toContain('aria-label="Excluir"');
});
