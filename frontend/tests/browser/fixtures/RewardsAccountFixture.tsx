import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, FinancialInstitution } from "@/lib/api";
import { CreateFinancialAccountDialog } from "@/routes/accounts/components/CreateFinancialAccountDialog";

const institution = {
	accountTypes: ["REWARDS"],
	currency: "BRL",
	id: "banco",
	name: "Banco",
	operatingCountryCodes: ["BR"],
} as unknown as FinancialInstitution;

// `?edit` opens a points account whose display conversion uses a different reference currency.
const account = new URLSearchParams(location.search).has("edit")
	? ({
			countryCode: "BR",
			id: "points",
			institution,
			institutionId: "banco",
			name: "Pontos",
			pointsBalance: 1500,
			rewardsAccount: {
				conversionAmount: 10,
				conversionCurrency: "USD",
				conversionPoints: 1000,
				financialAccountId: "points",
				id: "reward",
				initialBalance: "0",
				kind: "POINTS",
			},
			type: "REWARDS",
			updatedAt: "2026-01-01",
			userId: "user",
			yieldCurrency: "BRL",
		} as unknown as FinancialAccount)
	: undefined;

const submit = async (draft: unknown) => {
	(window as unknown as { submittedDraft?: unknown }).submittedDraft = draft;
};

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
		<TooltipProvider>
			<CreateFinancialAccountDialog
				account={account}
				defaultInstitutionId="banco"
				defaultType="REWARDS"
				institutions={[institution]}
				onCreate={submit}
				onOpenChange={() => {}}
				onUpdate={(_, draft) => submit(draft)}
				open
				pending={false}
				showTrigger={false}
			/>
		</TooltipProvider>
	</QueryClientProvider>,
);
