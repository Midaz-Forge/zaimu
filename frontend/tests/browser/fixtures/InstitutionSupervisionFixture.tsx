import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { configureQueryTags } from "@/lib/query-tags";
import { InstitutionCatalog } from "@/routes/admin/institutions/components/InstitutionCatalog";
import { ReservedInstitutions } from "@/routes/admin/institutions/components/ReservedInstitutions";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "admin" } as never });
const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({
		component: () => (
			<main className="mx-auto grid max-w-5xl gap-6 p-4">
				<InstitutionCatalog />
				<ReservedInstitutions />
			</main>
		),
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
