import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { EditTransactionDialog } from "@/components/transactions/EditTransactionDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, Transaction } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";

const account = (id: string, name: string, isHidden = false): FinancialAccount => ({
	assets: [{ assetCode: "BRL", balance: "0" }],
	createdAt: "2026-01-01",
	id,
	isHidden,
	name,
	type: "CHECKING",
	updatedAt: "2026-01-01",
	userId: "guest",
	yieldCurrency: "BRL",
});
const accounts = [
	account("visible", "Visível"),
	account("used", "Escondida em uso", true),
	account("unused", "Escondida sem uso", true),
];

// `?origin=unlisted` edits a transaction whose account is not in the user's list at all.
const origin = new URLSearchParams(location.search).get("origin") ?? "used";
// The detail endpoint returns the record without account names; only the list row has them.
const detail = {
	amount: 25,
	bookingCurrency: "BRL",
	createdAt: "2026-01-10",
	currency: "BRL",
	date: "2026-01-10",
	description: "Mercado",
	destinationFinancialAccountId: "visible",
	id: "transaction",
	originFinancialAccountId: origin,
	type: "TRANSFER",
} as Transaction;

useAuthStore.setState({ isAuthenticated: false, isGuestMode: true });
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
const accountsKey = queryKeys.accounts.list(identity);
client.setQueryData(
	accountsKey,
	accounts.filter(item => !item.isHidden),
);
client.setQueryData([...accountsKey, "including-hidden"], accounts);
client.setQueryData([...queryKeys.transactions.all(identity), "detail", detail.id], detail);

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<EditTransactionDialog
				onOpenChange={() => {}}
				open
				transaction={{ ...detail, destinationName: "Visível", originName: "Nome da listagem" }}
			/>
		</TooltipProvider>
	</QueryClientProvider>,
);
