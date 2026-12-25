import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { PolicyDraftDialog } from "@/components/institution-form/PolicyDraftDialog";
import { TooltipProvider } from "@/components/ui/Tooltip";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			<PolicyDraftDialog
				countries={["BR"]}
				institutionId="fixture"
				newProfileNames={[]}
				onOpenChange={() => {}}
				onSubmit={drafts => {
					Object.assign(window, { submittedDrafts: drafts });
				}}
				open
				profiles={[{ id: "standard", isDefault: true, name: "Padrão" }]}
			/>
		</TooltipProvider>
	</QueryClientProvider>,
);
