import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { PendingNotices } from "@/components/pending-notices";
import { EditTransactionDialog, NewTransactionDialog } from "@/components/transactions";
import { Button } from "@/components/ui/Button";
import { Toaster } from "@/components/ui/Sonner";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { configureQueryTags } from "@/lib/query-tags";
import { SharingPage } from "@/routes/sharing/components/SharingPage";
import { useAuthStore } from "@/stores/auth";

const screen = new URLSearchParams(location.search).get("screen");

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "me@example.com", id: "me", name: "Eu" } as never,
});

const sent: Transaction = {
	access: "OWNER",
	amount: 250,
	bookingCurrency: "BRL",
	counterpartOwnerId: "ana",
	counterpartOwnerName: "Ana Lima",
	counterpartTransactionId: "theirs",
	counterpartUserId: "ana",
	createdAt: "2026-12-20",
	currency: "BRL",
	date: "2026-12-20",
	id: "sent",
	linkedByUserId: "me",
	originFinancialAccountId: "checking",
	originName: "Nubank",
	time: "14:30",
	type: "TRANSFER",
};

/** An income already linked to a debt, about to become a transfer. */
const income: Transaction = {
	access: "OWNER",
	amount: 250,
	bookingCurrency: "BRL",
	createdAt: "2026-12-20",
	currency: "BRL",
	date: "2026-12-20",
	destinationFinancialAccountId: "checking",
	destinationName: "Nubank",
	id: "income",
	type: "INCOME",
};

const emptyTransfer = {
	amount: "",
	currency: "BRL",
	destinationFinancialAccountId: "",
	originFinancialAccountId: "",
};

function Screen() {
	if (screen === "sharing") return <SharingPage />;
	if (screen === "new")
		return <NewTransactionDialog onOpenChange={() => {}} open transferPreset={emptyTransfer} />;
	if (screen === "edit") return <EditTransactionDialog onOpenChange={() => {}} open transaction={sent} />;
	if (screen === "income")
		return <EditTransactionDialog onOpenChange={() => {}} open transaction={income} />;
	return (
		<div className="mx-auto max-w-3xl space-y-4 p-4">
			<PendingNotices contactTransfers shareInvitations />
			<Button variant="outline">Outra ação</Button>
		</div>
	);
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureMutationInvalidation(client);
configureQueryTags(client);
const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: Screen }),
});
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
			<Toaster />
		</TooltipProvider>
	</QueryClientProvider>,
);
