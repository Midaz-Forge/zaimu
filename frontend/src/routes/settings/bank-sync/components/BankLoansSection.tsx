import { Button } from "@/components/ui/Button";
import { FormSection } from "@/components/ui/FormSection";
import { useBankLoans } from "@/hooks/use-bank-sync";
import type { BankLoan } from "@/lib/api";
import { BankLoanRow } from "./BankLoanRow";

const waits = (loan: BankLoan) => loan.state === "PENDING" || loan.payments.length > 0;

/** Loan contracts of one connection: the ones waiting for the user first and open, the rest summarized. */
export function BankLoansSection({ connectionId }: { connectionId: string }) {
	const query = useBankLoans();
	if (query.isError)
		return (
			<div className="flex flex-wrap items-center gap-3" role="alert">
				<p>Não foi possível carregar os empréstimos do banco.</p>
				<Button onClick={() => void query.refetch()} size="sm" variant="outline">
					Tentar novamente
				</Button>
			</div>
		);
	const loans = (query.data ?? [])
		.filter(loan => loan.connectionId === connectionId)
		.toSorted((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? ""));
	if (!loans.length) return null;
	const waiting = loans.filter(waits);
	const others = loans.filter(loan => !waits(loan));
	const list = (rows: BankLoan[]) =>
		rows.map(loan => <BankLoanRow key={loan.id} loan={loan} loans={loans} />);
	return (
		<div className="space-y-3">
			<h4 className="font-medium">Empréstimos e financiamentos</h4>
			{list(waiting)}
			{others.length > 0 && (
				<FormSection
					summary={
						others.length === 1
							? "1 contrato sem pendências"
							: `${others.length} contratos sem pendências`
					}
					title="Sem pendências"
				>
					{list(others)}
				</FormSection>
			)}
		</div>
	);
}
