import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { RewardsProgramsPage } from "@/routes/admin/rewards-programs/components";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "admin@example.com", id: "admin", name: "Admin" } as never,
});
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
client.setQueryData(["admin-access", "admin"], { role: "ADMIN" });
client.setQueryData(
	["rewards-programs-admin", "suggestions"],
	[{ id: "smiles", name: "Smiles", status: "SUGGESTED", type: "AIRLINE", userId: "user" }],
);
client.setQueryData(
	["rewards-programs-admin", "catalog"],
	[{ id: "latam", name: "LATAM Pass", status: "APPROVED", type: "AIRLINE", userId: null }],
);

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/admin/rewards-programs"] }),
	routeTree: createRootRoute({
		component: () => (
			<TooltipProvider>
				<RewardsProgramsPage />
			</TooltipProvider>
		),
	}),
});

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<RouterProvider router={router} />
	</QueryClientProvider>,
);
