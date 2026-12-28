import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { TransactionListItem } from "@/components/transactions/TransactionListItem";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";

const now = new Date("2026-01-10T12:00:00Z");
useAuthStore.setState({
	isAuthenticated: false,
	user: {
		createdAt: now,
		email: "me@example.test",
		emailVerified: true,
		id: "me",
		name: "Eu",
		updatedAt: now,
	},
});

const base = {
	amount: 25,
	bookingCurrency: "BRL",
	createdAt: "2026-01-10",
	currency: "BRL",
	date: "2026-01-10",
	originName: "Conta corrente",
	type: "EXPENSE",
} as Transaction;
const rows: Transaction[] = [
	{
		...base,
		access: "EDIT",
		createdByName: "Eu",
		createdByUserId: "me",
		description: "Criado por mim",
		id: "mine",
		ownerId: "other",
	},
	{
		...base,
		access: "OWNER",
		createdByName: "Ana Souza",
		createdByUserId: "other",
		description: "Criado por Ana",
		id: "theirs",
		ownerId: "me",
	},
	{ ...base, access: "VIEW", description: "Criador desconhecido", id: "unknown", ownerId: "other" },
];

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={new QueryClient()}>
		<TooltipProvider>
			{rows.map(transaction => (
				<div data-testid={transaction.id} key={transaction.id}>
					<TransactionListItem
						layout="statement"
						onDelete={() => {}}
						onEdit={() => {}}
						transaction={transaction}
					/>
				</div>
			))}
		</TooltipProvider>
	</QueryClientProvider>,
);
