import { LuArrowLeftRight, LuChevronRight } from "react-icons/lu";
import { statementChip } from "@/components/transactions/StatementRow";
import { cn } from "@/lib/utils";

/** Statement row chip that opens the review of the transfer suggested for its transaction. */
export function SuggestedTransferChip({
	description,
	onReview,
}: {
	description?: null | string;
	onReview: () => void;
}) {
	return (
		<button
			aria-haspopup="dialog"
			aria-label={`Analisar transferência sugerida${description ? `: ${description}` : ""}`}
			className={cn(
				statementChip,
				// The pseudo-element enlarges the touch area without growing the row.
				"relative cursor-pointer overflow-visible border-[oklch(0.7_0.18_285/.35)] bg-[oklch(0.55_0.2_285/.14)] font-semibold text-[oklch(0.82_0.12_285)] transition-colors before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] hover:border-[oklch(0.7_0.18_285/.6)] hover:bg-[oklch(0.55_0.2_285/.26)] focus-visible:ring-2 focus-visible:ring-[oklch(0.7_0.18_285/.6)] focus-visible:outline-none",
			)}
			onClick={onReview}
			type="button"
		>
			<LuArrowLeftRight aria-hidden="true" /> Transferência sugerida
			<LuChevronRight aria-hidden="true" />
		</button>
	);
}
