import type { LoanReceipt } from "@zaimu/finance/loan-contract";
import { LuTrash2 } from "react-icons/lu";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { formatLocalDate } from "@/lib/date";
import { formatCurrency } from "./loan-format";

const labels: Record<Exclude<LoanReceipt["kind"], "REVERSAL">, string> = {
	ADVANCE: "Antecipação",
	PAYMENT: "Pagamento",
	PAYOFF: "Quitação",
	REFINANCE: "Refinanciamento",
};

/** One row of the payment history; the parent grid reserves the action column for every row when one has it. */
export function LoanReceiptRow({
	currency,
	disabled,
	onRemove,
	row,
}: {
	currency: string;
	disabled: boolean;
	onRemove?: () => void;
	row: LoanReceipt;
}) {
	const discount = row.allocations.reduce((sum, allocation) => sum + allocation.discount, 0);
	return (
		<div className="col-span-3 grid grid-cols-subgrid items-center rounded-xl border p-3">
			<span>
				{formatLocalDate(row.date)} - {row.kind !== "REVERSAL" && labels[row.kind]}
				{discount > 0.005 && (
					<span className="text-muted-foreground block text-xs">
						Desconto de {formatCurrency(discount, currency)}
					</span>
				)}
			</span>
			<strong>{formatCurrency(row.amount, currency)}</strong>
			{onRemove && (
				<ConfirmActionButton
					aria-label="Excluir pagamento"
					confirmation="Excluir este pagamento?"
					disabled={disabled}
					onConfirm={onRemove}
					size="icon"
					variant="outline"
				>
					<LuTrash2 />
				</ConfirmActionButton>
			)}
		</div>
	);
}
