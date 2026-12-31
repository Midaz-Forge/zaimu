import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { CreditPurchase } from "@/lib/api";
import { RefundCreditPurchaseDialog } from "@/routes/credit-cards/components/RefundCreditPurchaseDialog";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});

const purchase: CreditPurchase = {
	bookingCurrency: "BRL",
	creditCardId: "card",
	currentInstallment: 1,
	description: "Loja",
	id: "purchase",
	installmentAmount: 100,
	installments: 3,
	purchaseDate: "2025-12-01",
	statementId: "december",
	totalAmount: 300,
};

/** Opens as a new refund, without values recovered from a previous attempt. */
const untouched = new URLSearchParams(location.search).has("untouched");

function Fixture() {
	const [open, setOpen] = useState(true);
	return (
		<RefundCreditPurchaseDialog
			initialValues={untouched ? undefined : { date: "2026-01-01" }}
			onOpenChange={setOpen}
			onSubmit={async () => undefined}
			open={open}
			pending={false}
			purchase={purchase}
		/>
	);
}

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
		<TooltipProvider>
			<Fixture />
		</TooltipProvider>
	</QueryClientProvider>,
);
