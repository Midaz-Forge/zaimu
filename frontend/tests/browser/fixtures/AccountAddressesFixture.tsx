import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount } from "@/lib/api";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { configureQueryTags } from "@/lib/query-tags";
import { FinancialAccountCard } from "@/routes/accounts/components/FinancialAccountCard";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "owner" } as never });

const account = (id: string, name: string) =>
	({
		assets: [{ assetCode: "USDC", balance: "60", networkId: "eth" }],
		id,
		name,
		type: "CRYPTO",
	}) as unknown as FinancialAccount;

function Accounts() {
	return (
		<main className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
			{[account("wallet", "Phantom"), account("empty", "Ledger")].map(entry => (
				<FinancialAccountCard
					account={entry}
					institutions={[]}
					key={entry.id}
					onDelete={() => undefined}
					onHide={() => undefined}
					onUpdate={async () => undefined}
					rewardAccounts={[]}
				/>
			))}
		</main>
	);
}

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: Accounts }),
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
