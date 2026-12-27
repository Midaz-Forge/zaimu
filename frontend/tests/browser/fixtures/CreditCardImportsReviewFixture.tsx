import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CreditCardImportsReviewDialog } from "@/components/credit-card-imports/CreditCardImportsReviewDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});

function Fixture() {
	const [open, setOpen] = useState(true);
	return (
		<CreditCardImportsReviewDialog
			bankSyncOnly
			importId={open ? "june" : null}
			onOpenChange={setOpen}
			open={open}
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
