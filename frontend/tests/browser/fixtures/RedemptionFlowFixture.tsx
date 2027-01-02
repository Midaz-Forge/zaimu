import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { NewTransactionDialog } from "@/components/transactions/NewTransactionDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { CreditCard, FinancialAccount } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";

const pointsAccount = {
	assets: [],
	countryCode: "BR",
	createdAt: "2026-01-01",
	id: "points",
	institution: { id: "inter", name: "Banco Inter" },
	institutionId: "inter",
	name: "Pontos Inter",
	pointsBalance: 12000,
	rewardsAccount: {
		assetCode: "BRL",
		conversionAmount: 10,
		conversionCurrency: "BRL",
		conversionPoints: 1000,
		financialAccountId: "points",
		id: "reward",
		initialBalance: "0",
		kind: "POINTS",
	},
	type: "REWARDS",
	updatedAt: "2026-01-01",
	userId: "user",
	yieldCurrency: "BRL",
} as unknown as FinancialAccount;
const checking = {
	assets: [{ assetCode: "BRL", balance: "500" }],
	countryCode: "BR",
	createdAt: "2026-01-01",
	id: "checking",
	institution: { id: "inter", name: "Banco Inter" },
	institutionId: "inter",
	name: "Conta Inter",
	type: "CHECKING",
	updatedAt: "2026-01-01",
	userId: "user",
	yieldCurrency: "BRL",
} as unknown as FinancialAccount;
const card = {
	accountName: "Cartão Inter",
	currency: "BRL",
	financialAccountId: "card-account",
	id: "card",
} as unknown as CreditCard;

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
client.setQueryData(queryKeys.accounts.list(identity), [pointsAccount, checking]);
client.setQueryData(queryKeys.creditCards.list(identity), [card]);
client.setQueryData(
	["rewards-programs", identity],
	[{ id: "latam", name: "LATAM Pass", status: "APPROVED", type: "AIRLINE", userId: null }],
);

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<NewTransactionDialog account={pointsAccount} onOpenChange={() => {}} open />
		</TooltipProvider>
	</QueryClientProvider>,
);
