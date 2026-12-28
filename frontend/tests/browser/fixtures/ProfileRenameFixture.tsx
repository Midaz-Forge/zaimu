import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { InstitutionForm } from "@/components/institution-form";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { InstitutionUpdateDiff } from "@/routes/admin/institutions/components/ProposalDiff";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const review = new URLSearchParams(window.location.search).has("review");
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<TooltipProvider>
			{review ? (
				<InstitutionUpdateDiff
					current={{ id: "fixture", name: "Banco" }}
					institutionId="fixture"
					payload={{ profiles: [{ id: "plus", name: "Meli+" }] }}
				/>
			) : (
				<Dialog open>
					<DialogContent className="sm:max-w-3xl">
						<DialogTitle>Banco</DialogTitle>
						<DialogDescription>Edição da instituição</DialogDescription>
						<InstitutionForm
							institution={{ accountTypes: ["CHECKING"], id: "fixture", name: "Banco" }}
							mode="admin"
							onClose={() => {}}
						/>
					</DialogContent>
				</Dialog>
			)}
		</TooltipProvider>
	</QueryClientProvider>,
);
