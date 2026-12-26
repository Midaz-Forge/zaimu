import "@/index.css";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import type { TransferSuggestionPair } from "@/components/transfer-suggestions";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import {
	initialTransactionFilters,
	toTransactionQueryFilters,
} from "@/routes/transactions/-transaction-filters";
import { TransactionsPage } from "@/routes/transactions/components/TransactionsPage";
import { useAuthStore } from "@/stores/auth";

const date = "2026-12-20";
const expense = (id: string, description: string, amount: number): Transaction => ({
	amount,
	bookingCurrency: "BRL",
	createdAt: date,
	date,
	description,
	id,
	originFinancialAccountId: "bank",
	originName: "Banco do Brasil",
	time: "19:26",
	type: "EXPENSE",
});
const income = (id: string, description: string, amount: number): Transaction => ({
	amount,
	bookingCurrency: "BRL",
	createdAt: date,
	date,
	description,
	destinationFinancialAccountId: "wallet",
	destinationName: "Mercado Pago",
	id,
	time: "19:26",
	type: "INCOME",
});

// "single" belongs to one pair; "shared" could be the counterpart of two different expenses.
const single = expense("single", "Pix enviado", 330);
const singleIncome = income("single-income", "Pix recebido", 330);
const shared = income("shared", "Depósito", 50);
const first = expense("first", "Primeira saída", 50);
const second = expense("second", "Segunda saída", 50);
const plain = expense("plain", "Mercado", 20);
const suggestions: TransferSuggestionPair[] = [
	{ counterpart: singleIncome, transaction: single },
	{ counterpart: shared, transaction: first },
	{ counterpart: shared, transaction: second },
];

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});
const identity = getCurrentCacheIdentity()!;
const suggestionsKey = [...queryKeys.transactions.list(identity, {}), "transfer-suggestions"];
const client: QueryClient = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	// Stands in for the refetch that follows a decision: the server no longer returns that pair.
	mutationCache: new MutationCache({
		onSuccess: (_data, variables) => {
			const settled = variables as TransferSuggestionPair;
			client.setQueryData<TransferSuggestionPair[]>(suggestionsKey, pairs =>
				pairs?.filter(
					pair =>
						pair.transaction.id !== settled.transaction.id ||
						pair.counterpart.id !== settled.counterpart.id,
				),
			);
		},
	}),
});
client.setQueryData(suggestionsKey, suggestions);
client.setQueryData(
	queryKeys.transactions.list(identity, toTransactionQueryFilters(initialTransactionFilters)),
	{
		pageParams: [{ limit: 50 }],
		pages: [
			{
				days: [
					{
						date,
						endingBalance: 0,
						transactions: [single, singleIncome, shared, first, second, plain],
					},
				],
				hasMore: false,
				nextCursor: null,
			},
		],
	},
);

client.setQueryData(
	[
		...queryKeys.accountYields.all(identity),
		"transaction-list",
		toTransactionQueryFilters(initialTransactionFilters),
		{ endDate: undefined, startDate: undefined, visibility: initialTransactionFilters.visibility },
	],
	{ pageParams: [undefined], pages: [{ accountNames: [], items: [], nextCursor: null }] },
);

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: TransactionsPage }),
});
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router} />
		</TooltipProvider>
	</QueryClientProvider>,
);
