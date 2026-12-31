import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createLoanContract } from "@zaimu/finance/loan-contract";
import { createRoot } from "react-dom/client";
import { NewTransactionDialog } from "@/components/transactions/NewTransactionDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount } from "@/lib/api";
import { getCurrentCacheIdentity, queryKeys } from "@/lib/query-cache";
import { LoanContractEditor } from "@/routes/loans/components/LoanContractEditor";
import { useAuthStore } from "@/stores/auth";

const account = (
	id: string,
	institution: string,
	type: FinancialAccount["type"],
	name: string | null = null,
) =>
	({
		assets: [{ assetCode: "BRL", balance: "12.5" }],
		createdAt: "2026-01-01",
		id,
		institution: {
			id: institution,
			logoUrl: `/test-logos/${institution.toLowerCase()}.svg`,
			name: institution,
		},
		institutionId: institution,
		isHidden: false,
		name,
		...(type === "REWARDS" && { rewardsAccount: { kind: "CASHBACK" } }),
		type,
		updatedAt: "2026-01-01",
		userId: "owner",
		yieldCurrency: "BRL",
	}) as unknown as FinancialAccount;

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	user: { email: "owner@example.test", id: "owner", name: "Owner" } as never,
});
const client = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
client.setQueryData(queryKeys.accounts.list(getCurrentCacheIdentity()!), [
	account("checking", "Nubank", "CHECKING"),
	account("nubank-rewards", "Nubank", "REWARDS"),
	account("picpay-rewards", "PicPay", "REWARDS"),
	account("named-rewards", "PicPay", "REWARDS", "Cashback Shopee"),
]);

const identity = getCurrentCacheIdentity()!;
client.setQueryData(queryKeys.debts.ledger(identity), {
	people: [
		{ id: "ana", name: "Ana Souza" },
		{ id: "bruno", name: "Bruno Lima" },
	],
});
// A purchase on the store's own credit line, saved before it had a debt.
const storeBook = createLoanContract("store-loan", null, {
	amortization: "PRICE",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2027-01-10",
	graceInterest: "PAY",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 300,
	rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
	startDate: "2026-12-10",
	totalInstallments: 3,
});
client.setQueryData(queryKeys.loans.list(identity), [
	{
		cashbackAmount: 15,
		cashbackCurrency: "BRL",
		deductCashbackFromDebt: true,
		id: "store-loan",
		lender: "Shopee",
		storeName: "Shopee",
		tags: [],
		userId: "owner",
	},
]);

// `?form=contract` opens a new loan contract, `?form=edit` the saved store credit purchase; the default is
// the store credit purchase flow.
const form = new URLSearchParams(location.search).get("form");

const router = createRouter({
	history: createMemoryHistory(),
	routeTree: createRootRoute({
		component: () =>
			form === "contract" || form === "edit" ? (
				<LoanContractEditor book={form === "edit" ? storeBook : undefined} onClose={() => {}} />
			) : (
				<NewTransactionDialog onOpenChange={() => {}} open />
			),
	}),
});

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router as never} />
		</TooltipProvider>
	</QueryClientProvider>,
);
