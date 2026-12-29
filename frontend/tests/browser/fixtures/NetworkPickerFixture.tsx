import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { NetworkPicker } from "@/components/network-suggestions";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { configureQueryTags } from "@/lib/query-tags";
import { NetworkCatalog } from "@/routes/admin/networks/components/NetworkCatalog";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ isAuthenticated: true, isGuestMode: false, user: { id: "admin" } as never });

function Pickers() {
	const [origin, setOrigin] = useState<string | null>(null);
	const [destination, setDestination] = useState<string | null>(null);
	return (
		<main className="mx-auto grid max-w-3xl gap-6 p-4">
			<NetworkPicker assetCode="ETH" label="Rede de origem" onChange={setOrigin} value={origin} />
			<NetworkPicker
				assetCode="NXPC"
				label="Rede de destino"
				onChange={setDestination}
				originNetworkId="henesys"
				value={destination}
			/>
			<NetworkCatalog />
		</main>
	);
}

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: Pickers }),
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
