import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { configureQueryTags } from "@/lib/query-tags";
import { AccountProfilesPage } from "@/routes/admin/account-profiles/components";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	user: { email: "admin@example.test", id: "admin", name: "Admin" } as never,
});
const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/admin/account-profiles"] }),
	routeTree: createRootRoute({ component: () => <AccountProfilesPage /> }),
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureQueryTags(client);
configureMutationInvalidation(client, { currency: () => "BRL", identity: () => "user:admin" });
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
		</TooltipProvider>
	</QueryClientProvider>,
);
