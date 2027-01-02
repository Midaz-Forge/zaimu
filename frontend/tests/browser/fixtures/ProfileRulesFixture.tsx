import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ProfileDialog } from "@/components/institution-form/ProfileDialog";
import { buildProposalBody, initialFormState } from "@/components/institution-form/proposal";
import type { ExistingProfile, InstitutionFormSource } from "@/components/institution-form/types";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { useAuthStore } from "@/stores/auth";

const institution: InstitutionFormSource = {
	accountTypes: ["CHECKING", "CREDIT_CARD"],
	creditCardRules: {
		cardNetwork: "MASTERCARD",
		cardTiers: ["Gold", "Platinum"],
		cashback: null,
		cashbackRules: [
			{
				cumulative: false,
				destinationType: "REWARDS",
				estimatedDays: null,
				id: "base-black",
				name: "Cartão black",
				paymentScope: "ANY",
				rate: 1.2,
				stores: [],
			},
		],
		workingDueDate: false,
	},
	creditStatementClosingInclusive: true,
	id: "fixture",
	name: "Banco",
};
const profiles: ExistingProfile[] = [
	{ creditCardRules: null, id: "standard", isDefault: true, name: "Padrão" },
	{ creditCardRules: null, id: "epic", isDefault: false, name: "Epic" },
];

function Fixture() {
	const [state, setState] = useState(() => initialFormState(institution));
	Object.assign(window, { proposal: buildProposalBody(state, institution, profiles) });
	return (
		<ProfileDialog
			disabled={false}
			institutionId="fixture"
			offersCards
			offersYield
			onChange={patch => setState(previous => ({ ...previous, ...patch }))}
			onClose={() => {}}
			profiles={profiles}
			state={state}
			target={{ id: "epic", name: "Epic" }}
		/>
	);
}

useAuthStore.setState({
	isAuthenticated: true,
	isGuestMode: false,
	isInitialized: true,
	user: { email: "user@example.com", id: "user", name: "User" } as never,
});
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<Fixture />
		</TooltipProvider>
	</QueryClientProvider>,
);
