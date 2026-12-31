import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount } from "@/lib/api";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { configureQueryTags } from "@/lib/query-tags";
import { FinancialAccountStatementDialog } from "@/routes/accounts/components/FinancialAccountStatementDialog";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	user: { id: "owner" } as never,
});

const account = {
	access: "OWNER",
	assets: [{ assetCode: "BRL", balance: "545.00" }],
	id: "nubank-rewards",
	institutionId: "nubank",
	name: "Pontos / cashback",
	ownerId: "owner",
	rewardsAccount: {
		assetCode: "BRL",
		financialAccountId: "nubank-rewards",
		id: "nubank-rewards-record",
		initialBalance: "0",
		kind: "CASHBACK",
	},
	type: "REWARDS",
	userId: "owner",
	yieldCurrency: "BRL",
} as unknown as FinancialAccount;

function Statement() {
	return (
		<FinancialAccountStatementDialog
			account={account}
			onOpenChange={() => {}}
			open
			rewardAccounts={[account]}
		/>
	);
}

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: Statement }),
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureQueryTags(client);
configureMutationInvalidation(client);
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
		</TooltipProvider>
	</QueryClientProvider>,
);
