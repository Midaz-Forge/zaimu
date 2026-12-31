import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { EditDebtShareDialog } from "@/components/transactions/EditDebtShareDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, Transaction } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";

const account = (id: string, name: string, extra: Partial<FinancialAccount> = {}): FinancialAccount => ({
	assets: [{ assetCode: "BRL", balance: "0" }],
	createdAt: "2026-01-01",
	id,
	name,
	type: "CHECKING",
	updatedAt: "2026-01-01",
	userId: "me",
	yieldCurrency: "BRL",
	...extra,
});
const accounts = [
	account("checking", "Nubank"),
	account("card-account", "Cartão", { type: "CREDIT_CARD" }),
	account("shared", "Compartilhada", { access: "VIEW", ownerId: "other" }),
];
const now = new Date("2026-04-10T12:00:00Z");
useAuthStore.setState({
	isAuthenticated: true,
	user: {
		createdAt: now,
		email: "me@example.test",
		emailVerified: true,
		id: "me",
		name: "Eu",
		updatedAt: now,
	},
});
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
client.setQueryData(
	queryKeys.accounts.list(identity),
	accounts.filter(item => !item.access),
);
client.setQueryData([...queryKeys.accounts.list(identity), "including-hidden"], accounts);
const transaction: Transaction = {
	access: "OWNER",
	amount: 40,
	bookingCurrency: "BRL",
	createdAt: "2026-04-10T12:00:00.000Z",
	createdByName: "Ana Souza",
	createdByUserId: "ana",
	currency: "BRL",
	date: "2026-04-10",
	debtShare: {
		accountId: "checking",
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
	originFinancialAccountId: "checking",
	originName: "Nubank",
	ownerId: "me",
	source: "FINANCIAL_ACCOUNT",
	tags: ["Painho"],
	type: "EXPENSE",
};
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<EditDebtShareDialog onOpenChange={() => {}} open transaction={transaction} />
		</TooltipProvider>
	</QueryClientProvider>,
);
