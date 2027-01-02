import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount, FinancialInstitution } from "@/lib/api";
import { CreateFinancialAccountDialog } from "@/routes/accounts/components/CreateFinancialAccountDialog";
import { useAuthStore } from "@/stores/auth";

const institution = {
	accountTypes: ["CHECKING", "CREDIT_CARD"],
	creditCardRules: {
		cardTiers: ["Gold", "Platinum"],
		cashback: null,
		workingDueDate: false,
	},
	id: "picpay",
	name: "PicPay",
	operatingCountryCodes: ["BR"],
} as unknown as FinancialInstitution;

const account = {
	assets: [{ assetCode: "BRL", balance: "0", networkId: null }],
	countryCode: "BR",
	creditCard: {
		cardNetwork: "MASTERCARD",
		cardTier: null,
		creditLimit: 5000,
		currency: "BRL",
		dueDay: 17,
		paymentSuggestionsEnabled: true,
		statementDay: 10,
		workingDueDate: false,
	},
	id: "card-account",
	institution,
	institutionId: "picpay",
	name: "Cartão PicPay",
	type: "CREDIT_CARD",
	userId: "user",
	yieldCurrency: "BRL",
} as unknown as FinancialAccount;

const submit = async (draft: unknown) => {
	(window as unknown as { submittedDraft?: unknown }).submittedDraft = draft;
};

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
		<TooltipProvider>
			<CreateFinancialAccountDialog
				account={account}
				defaultInstitutionId="picpay"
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
