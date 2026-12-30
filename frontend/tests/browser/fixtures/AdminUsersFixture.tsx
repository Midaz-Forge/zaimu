import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { configureQueryTags } from "@/lib/query-tags";
import { UsersPage } from "@/routes/admin/users/components";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "owner" } as never });
const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/admin/users"] }),
	routeTree: createRootRoute({
		component: () => <UsersPage />,
	}),
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureQueryTags(client);
configureMutationInvalidation(client, { currency: () => "BRL", identity: () => "user:owner" });
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
		</TooltipProvider>
	</QueryClientProvider>,
);
