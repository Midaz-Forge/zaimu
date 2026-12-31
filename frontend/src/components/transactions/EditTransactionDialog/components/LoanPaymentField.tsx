import { useOwnerLabel } from "@/components/sharing";
import { CustomSelect } from "@/components/ui/CustomSelect";
import type { Loan } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";

/** Lets an existing expense pay a loan, or names the loan it already pays. */
export function LoanPaymentField({
	laterOperation,
	linked,
	loans,
	onValueChange,
	value,
}: {
	/** Date of a contract operation after the transaction, which prevents the association. */
	laterOperation: string | null;
	linked?: Loan;
	loans: readonly Loan[];
	onValueChange: (loanId: string) => void;
	value: string;
}) {
	const ownerLabel = useOwnerLabel();
	const loanLabel = (loan: Loan) => ownerLabel(loan.description?.trim() || loan.lender, loan);
	if (linked)
		return (
			<p className="text-muted-foreground text-sm">
				Esta transação paga o empréstimo <strong>{loanLabel(linked)}</strong>. Para desfazer, estorne
				o pagamento no contrato.
			</p>
		);
	if (!loans.length) return null;
	return (
		<div className="grid gap-1.5">
			<CustomSelect
				autoSelectSingle={false}
				label="Pagamento de empréstimo"
				onValueChange={onValueChange}
				options={[
					{ label: "Não associar", special: true, value: "" },
					...loans.map(loan => ({
						keywords: [loan.lender],
						label: `${loanLabel(loan)} · ${loan.remainingInstallments} ${loan.remainingInstallments === 1 ? "parcela restante" : "parcelas restantes"}`,
						value: loan.id,
					})),
				]}
				placeholder="Não associar"
				searchable
				value={value}
				variant="glass"
			/>
			{laterOperation ? (
				<p className="text-destructive text-xs" role="alert">
					O contrato já tem uma operação em {formatLocalDate(laterOperation)}, posterior a esta
					transação. Associe os pagamentos em ordem de data.
				</p>
			) : null}
		</div>
	);
}
