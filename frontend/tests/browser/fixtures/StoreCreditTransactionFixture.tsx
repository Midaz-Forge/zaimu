import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createLoanContract } from "@zaimu/finance/loan-contract";
import { createRoot } from "react-dom/client";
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
const purchase = {
	amount: 90,
	bookingCurrency: "BRL",
	createdAt: date,
	date,
	installmentAmount: 30,
	installments: 3,
	time: "14:30",
	type: "EXPENSE",
} as const;
const transactions: Transaction[] = [
	{
		...purchase,
		debtSplitSummary: { ownerAmount: 0, participants: [{ amount: 90, debtPersonName: "Duda" }] },
		description: "Fone de ouvido",
		id: "store-credit",
		originName: "Shopee",
		source: "LOAN",
		sourceName: "Shopee",
		storeName: "Shopee",
		tags: ["eletrônicos"],
	},
	{
		...purchase,
		creditCardId: "card",
		description: "Teclado",
		id: "card-purchase",
		originName: "Nubank",
		source: "CREDIT_CARD",
		storeName: "Kabum",
		tags: ["eletrônicos"],
	},
];

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});
const identity = getCurrentCacheIdentity()!;
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
const filters = toTransactionQueryFilters(initialTransactionFilters);
client.setQueryData([...queryKeys.transactions.list(identity, {}), "transfer-suggestions"], []);
client.setQueryData(queryKeys.transactions.list(identity, filters), {
	pageParams: [{ limit: 50 }],
	pages: [{ days: [{ date, endingBalance: 0, transactions }], hasMore: false, nextCursor: null }],
});
client.setQueryData(
	[
		...queryKeys.accountYields.all(identity),
		"transaction-list",
		filters,
		{ endDate: undefined, startDate: undefined, visibility: initialTransactionFilters.visibility },
	],
	{ pageParams: [undefined], pages: [{ accountNames: [], items: [], nextCursor: null }] },
);
client.setQueryData(
	[...queryKeys.loans.all(identity), "contract", "store-credit"],
	createLoanContract("store-credit", null, {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-20",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 90,
		rate: { fixedRate: 0 },
		startDate: date,
		totalInstallments: 3,
	}),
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
