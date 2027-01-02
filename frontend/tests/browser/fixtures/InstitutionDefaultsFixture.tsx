import "@/index.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CashbackRulesSection } from "@/components/institution-form/CashbackRulesSection";
import { InvoiceSection } from "@/components/institution-form/InvoiceSection";
import { LoanRulesSection } from "@/components/institution-form/LoanRulesSection";
import { buildProposalBody, initialFormState } from "@/components/institution-form/proposal";
import { TooltipProvider } from "@/components/ui/Tooltip";

const institution = { id: "fixture", name: "Banco" };

function Fixture() {
	const [state, setState] = useState(() => initialFormState(institution));
	Object.assign(window, { proposal: buildProposalBody(state, institution, []) });
	return (
		<main className="grid gap-4 p-4">
			<InvoiceSection
				disabled={false}
				onChange={patch => setState(previous => ({ ...previous, ...patch }))}
				state={state}
			/>
			<CashbackRulesSection
				disabled={false}
				onChange={rules => setState(previous => ({ ...previous, rules }))}
				rules={state.rules}
			/>
			<LoanRulesSection
				disabled={false}
				onChange={rules => setState(previous => ({ ...previous, rules }))}
				rules={state.rules}
			/>
		</main>
	);
}

createRoot(document.getElementById("root")!).render(
	<TooltipProvider>
		<Fixture />
	</TooltipProvider>,
);
