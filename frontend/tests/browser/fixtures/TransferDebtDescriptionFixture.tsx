import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { EditTransactionDialog, NewTransactionDialog } from "@/components/transactions";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, Transaction } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";

const account = (id: string, name: string, owner?: object) =>
	({
		assets: [{ assetCode: "BRL", balance: "0" }],
		createdAt: "2026-01-01",
		id,
		isHidden: false,
		name,
		type: "CHECKING",
		updatedAt: "2026-01-01",
		userId: "guest",
		yieldCurrency: "BRL",
		...owner,
	}) as FinancialAccount;
const accounts = [
	account("mine", "Minha conta"),
	account("theirs", "Conta da Ana", { access: "EDIT", ownerId: "ana", ownerName: "Ana" }),
];
const transfer = {
	amount: 25,
	bookingCurrency: "BRL",
	createdAt: "2026-01-10",
	currency: "BRL",
	date: "2026-01-10",
	debtSplit: {
		mode: "SHARES",
		ownerShares: null,
		participants: [{ amount: 25, debtPersonId: "ana-person", description: "Aluguel", shares: 1 }],
	},
	description: "Pix",
	destinationFinancialAccountId: "theirs",
	id: "transaction",
	originFinancialAccountId: "mine",
	type: "TRANSFER",
} as unknown as Transaction;
const preset = {
	amount: "25",
	currency: "BRL",
	destinationFinancialAccountId: "theirs",
	originFinancialAccountId: "mine",
};

useAuthStore.setState({ isAuthenticated: false, isGuestMode: true });
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
const accountsKey = queryKeys.accounts.list(identity);
client.setQueryData(accountsKey, accounts);
client.setQueryData([...accountsKey, "including-hidden"], accounts);
client.setQueryData([...queryKeys.transactions.all(identity), "detail", transfer.id], transfer);
client.setQueryData(queryKeys.debts.ledger(identity), { people: [{ id: "ana-person", name: "Ana" }] });

// `?dialog=edit` opens a saved transfer; otherwise a new one is prefilled.
const editing = new URLSearchParams(location.search).get("dialog") === "edit";
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			{editing ? (
				<EditTransactionDialog onOpenChange={() => {}} open transaction={transfer} />
			) : (
				<NewTransactionDialog onOpenChange={() => {}} open transferPreset={preset} />
			)}
		</TooltipProvider>
	</QueryClientProvider>,
);
