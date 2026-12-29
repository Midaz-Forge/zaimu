import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { configureQueryTags } from "@/lib/query-tags";
import { CryptoAssetsPage } from "@/routes/admin/crypto-assets/components";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "admin" } as never });
const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({
		component: () => <CryptoAssetsPage />,
	}),
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureQueryTags(client);
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
		</TooltipProvider>
	</QueryClientProvider>,
);
