import type { LoanReceipt } from "@zaimu/finance/loan-contract";
import { LuTrash2 } from "react-icons/lu";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { formatLocalDate } from "@/lib/date";
import { formatCurrency, formatInstallments } from "./loan-format";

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
	installments,
	onRemove,
	partial,
	row,
}: {
	currency: string;
	disabled: boolean;
	/** Numbers of the installments the receipt settled. */
	installments: number[];
	onRemove?: () => void;
	/** Paid part of an installment; the rest stays due in a later receipt. */
	partial?: boolean;
	row: LoanReceipt;
}) {
	const discount = row.allocations.reduce((sum, allocation) => sum + allocation.discount, 0);
	const detail = [
		installments.length ? `${formatInstallments(installments)}${partial ? " (parcial)" : ""}` : null,
		discount > 0.005 ? `Desconto de ${formatCurrency(discount, currency)}` : null,
		row.lateCharges > 0.005 ? `Multa de ${formatCurrency(row.lateCharges, currency)}` : null,
	].filter(Boolean);
	return (
		<div className="col-span-3 grid grid-cols-subgrid items-center rounded-xl border p-3">
			<span>
				{formatLocalDate(row.date)} - {row.kind !== "REVERSAL" && labels[row.kind]}
				{detail.length > 0 && (
					<span className="text-muted-foreground block text-xs">{detail.join(" · ")}</span>
				)}
			</span>
			<span className="text-right">
				<strong>{formatCurrency(row.amount, currency)}</strong>
				<span className="text-muted-foreground block text-xs">Valor pago</span>
			</span>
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
