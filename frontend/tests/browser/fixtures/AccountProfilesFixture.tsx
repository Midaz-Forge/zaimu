import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount } from "@/lib/api";
import { configureMutationInvalidation } from "@/lib/mutation-cache";
import { AccountProfileDialog } from "@/routes/accounts/components/AccountProfileDialog";
import { CreateFinancialAccountDialog } from "@/routes/accounts/components/CreateFinancialAccountDialog";
import { FinancialAccountCard } from "@/routes/accounts/components/FinancialAccountCard";
import { useAuthStore } from "@/stores/auth";

const institution = {
	accountTypes: ["CHECKING", "SAVINGS"],
	currency: "BRL",
	id: "picpay",
	name: "PicPay",
	operatingCountryCodes: ["BR"],
	status: "APPROVED" as const,
};
const account = {
	accountProfileChanges: [
		{
			effectiveDate: "2026-01-01",
			institutionProfileId: null,
			name: "Cofrinho Turbinado",
			settings: { yieldReferencePercentage: 121, yieldReferenceType: "CDI" },
		},
	],
	assets: [{ assetCode: "BRL", balance: "1000" }],
	createdAt: "2026-01-01",
	id: "pig",
	institution,
	institutionId: "picpay",
	name: "Cofrinho",
	type: "SAVINGS",
	updatedAt: "2026-01-01",
	userId: "user",
	yieldCurrency: "BRL",
} as FinancialAccount;

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	user: { email: "user@example.test", id: "user", name: "User" } as never,
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
configureMutationInvalidation(client);
const screen = new URLSearchParams(location.search).get("screen");
const submitted = window as unknown as { submittedAccount?: unknown };
const save = async (data: unknown) => {
	submitted.submittedAccount = data;
};

function Screen() {
	if (screen === "timeline") return <AccountProfileDialog account={account} onOpenChange={() => {}} open />;
	if (screen === "card")
		return (
			<div className="max-w-sm p-4">
				<FinancialAccountCard
					account={account}
					institutionName="PicPay"
					institutions={[institution]}
					onDelete={() => {}}
					onHide={() => {}}
					onUpdate={save}
					rewardAccounts={[]}
				/>
			</div>
		);
	return (
		<CreateFinancialAccountDialog
			defaultInstitutionId="picpay"
			defaultType="SAVINGS"
			institutions={[institution]}
			onCreate={save}
			open
			pending={false}
			showTrigger={false}
		/>
	);
}
const router = createRouter({
	history: createMemoryHistory(),
	routeTree: createRootRoute({ component: Screen }),
});

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<RouterProvider router={router as never} />
		</TooltipProvider>
	</QueryClientProvider>,
);
