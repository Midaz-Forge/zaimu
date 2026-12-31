import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { EditTransactionDialog } from "@/components/transactions/EditTransactionDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, Loan, Transaction } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";

const account = {
	assets: [{ assetCode: "BRL", balance: "0" }],
	createdAt: "2026-01-01",
	id: "account",
	name: "Conta corrente",
	type: "CHECKING",
	updatedAt: "2026-01-01",
	userId: "user",
	yieldCurrency: "BRL",
} as FinancialAccount;
const loan = (id: string, description: string, effectiveDate: string, receipts: object[] = []) =>
	({
		contractBook: {
			loanId: id,
			receipts,
			revision: 1,
			versions: [{ effectiveDate, reason: "CREATE", revision: 1 }],
		},
		currency: "BRL",
		description,
		id,
		lender: "Banco Exemplo",
		remainingInstallments: 5,
	}) as unknown as Loan;
// `?linked` edits a transaction that already pays a loan.
const linked = new URLSearchParams(location.search).has("linked");
const detail = {
	amount: 100,
	bookingCurrency: "BRL",
	createdAt: "2026-01-10",
	currency: "BRL",
	date: "2026-01-10",
	description: "Parcela",
	id: "transaction",
	originFinancialAccountId: "account",
	type: "EXPENSE",
} as Transaction;

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "user" } as never });
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
const accountsKey = queryKeys.accounts.list(identity);
client.setQueryData(accountsKey, [account]);
client.setQueryData([...accountsKey, "including-hidden"], [account]);
client.setQueryData(queryKeys.creditCards.list(identity), []);
client.setQueryData(queryKeys.loans.list(identity), [
	loan(
		"car",
		"Carro",
		"2025-12-01",
		linked ? [{ id: "receipt", kind: "PAYMENT", transactionId: "transaction" }] : [],
	),
	loan("house", "Reforma", "2026-02-15"),
]);
client.setQueryData([...queryKeys.transactions.all(identity), "detail", detail.id], detail);

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<EditTransactionDialog onOpenChange={() => {}} open transaction={detail} />
		</TooltipProvider>
	</QueryClientProvider>,
);
