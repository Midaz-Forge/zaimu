import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuArrowRightLeft, LuDownload } from "react-icons/lu";
import { rowsOwnedBy } from "@/components/sharing";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { type BankLoan, bankSyncApi, type Loan } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { formatLocalDate } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { payrollRecurrences } from "@/routes/loans/components/loan-payroll";
import { candidateLoans, needsRecurrence } from "./bank-loan-labels";
import { useResolveBankLoan } from "./use-resolve-bank-loan";

const NEW_LOAN = "new";
const loanLabel = (loan: Loan) =>
	[
		loan.description?.trim() || loan.lender,
		createCurrencyFormatter(loan.currency ?? "BRL").format(loan.principalAmount),
		formatLocalDate(loan.startDate.slice(0, 10)),
	].join(" - ");

/** What a bank contract needs to enter the app: which loan it is, who pays it and, if ported, what replaced it. */
export function BankLoanForm({
	loan,
	loans,
	mode,
	onClose,
}: {
	loan: BankLoan;
	/** Contracts of the same connection: a local loan already linked to one is not offered again. */
	loans: BankLoan[];
	mode: "IMPORT" | "PORTABILITY";
	onClose: () => void;
}) {
	const identity = useCacheIdentity();
	const { pending, run } = useResolveBankLoan();
	const porting = mode === "PORTABILITY";
	const payroll = needsRecurrence(loan);
	const [target, setTarget] = useState(loan.candidateLoanIds[0] ?? NEW_LOAN);
	const [successor, setSuccessor] = useState(loan.successor?.loanId ?? "");
	const [recurrenceChoice, setRecurrence] = useState("");
	const [institution, setInstitution] = useState("");
	const locals = useQuery({
		enabled: Boolean(identity),
		queryFn: () => dataService.loans.getAll(),
		queryKey: queryKeys.loans.list(identity!),
	});
	const recurrences = useQuery({
		enabled: Boolean(identity) && payroll,
		queryFn: dataService.recurrences.getAll,
		queryKey: [...queryKeys.recurring.all(identity!), "owner", ""],
	});
	const needsInstitutionQuery = !loan.loanId && !loan.institutionId;
	const institutions = useQuery({
		enabled: Boolean(identity) && needsInstitutionQuery,
		queryFn: () => dataService.financialInstitutions.getAll(),
		queryKey: ["identity", identity, "loan-institutions"],
	});
	if (
		locals.isPending ||
		(payroll && recurrences.isPending) ||
		(needsInstitutionQuery && institutions.isPending)
	)
		return <Skeleton className="h-32" />;
	const failed = [locals, recurrences, institutions].find(query => query.isError);
	if (failed)
		return (
			<div className="space-y-3" role="alert">
				<p>Não foi possível carregar as opções.</p>
				<ActionGroup>
					<Button onClick={onClose} size="sm" variant="outline">
						Descartar
					</Button>
					<Button onClick={() => void failed.refetch()} size="sm" variant="outline">
						Tentar novamente
					</Button>
				</ActionGroup>
			</div>
		);
	const own = rowsOwnedBy(locals.data ?? [], "").filter(row => (row.currency ?? "BRL") === loan.currency);
	const linked = new Set(loans.map(row => row.loanId));
	const existing = own.filter(row => !linked.has(row.id) && row.id !== successor);
	const candidates = candidateLoans(loan.candidateLoanIds, existing);
	const selected =
		target === NEW_LOAN || candidates.some(row => row.id === target)
			? target
			: (candidates[0]?.id ?? NEW_LOAN);
	const creating = !loan.loanId && selected === NEW_LOAN;
	const asksInstitution = creating && !loan.institutionId;
	const linkedRecurrence = own.find(row => row.id === selected)?.recurrenceId ?? "";
	const salaries = payrollRecurrences(
		rowsOwnedBy(recurrences.data ?? [], ""),
		loan.startDate ?? "",
		linkedRecurrence,
	);
	const recurrence = recurrenceChoice || linkedRecurrence;
	const ready =
		(!porting || successor) && (!payroll || recurrence) && (!asksInstitution || institution) && !pending;
	return (
		<form
			className="space-y-3"
			onSubmit={async event => {
				event.preventDefault();
				if (!ready) return;
				const done = await run(
					() =>
						bankSyncApi.resolveLoan(loan.id, {
							action: mode,
							institutionId: asksInstitution ? institution : null,
							loanId: creating || loan.loanId ? null : selected,
							recurrenceId: payroll ? recurrence : null,
							successorLoanId: porting ? successor : null,
						}),
					porting ? "Portabilidade vinculada" : "Contrato importado",
				);
				if (done) onClose();
			}}
		>
			{!loan.loanId && candidates.length > 0 && (
				<CustomSelect
					disabled={pending}
					label="Empréstimo no Zaimu"
					onValueChange={setTarget}
					options={[
						{ label: "Criar a partir do banco", special: true, value: NEW_LOAN },
						...candidates.map(row => ({ label: loanLabel(row), value: row.id })),
					]}
					placeholder="Selecione o empréstimo"
					searchable
					value={selected}
				/>
			)}
			{asksInstitution && (
				<CustomSelect
					disabled={pending}
					label="Instituição financeira"
					onValueChange={setInstitution}
					options={(institutions.data ?? []).map(row => ({ label: row.name, value: row.id }))}
					placeholder="Selecione a instituição"
					required
					searchable
					value={institution}
				/>
			)}
			{payroll && (
				<>
					<CustomSelect
						disabled={pending}
						label="Recorrência do salário"
						onValueChange={setRecurrence}
						options={salaries.map(row => ({ label: row.name, value: row.id }))}
						placeholder="Selecione a recorrência"
						required
						searchable
						value={recurrence}
					/>
					<p className="text-muted-foreground text-sm">
						{salaries.length
							? "Os descontos que o banco já confirmou são lançados em cada salário passado, e os próximos entram com cada novo salário."
							: "Crie antes uma recorrência de entrada com conta de destino para o seu salário."}
					</p>
				</>
			)}
			{porting && (
				<>
					<CustomSelect
						disabled={pending}
						label="Contrato que substituiu este"
						onValueChange={setSuccessor}
						options={own
							.filter(row => row.id !== loan.loanId && row.id !== target)
							.map(row => ({ label: loanLabel(row), value: row.id }))}
						placeholder="Selecione o empréstimo novo"
						required
						searchable
						value={successor}
					/>
					<p className="text-muted-foreground text-sm">
						Este contrato é encerrado na data do novo, sem lançar pagamento em conta.
					</p>
				</>
			)}
			<ActionGroup>
				<Button disabled={pending} onClick={onClose} size="sm" type="button" variant="outline">
					Descartar
				</Button>
				<Button disabled={!ready} size="sm" type="submit">
					{porting ? <LuArrowRightLeft /> : <LuDownload />}
					{porting ? "Vincular" : "Importar"}
				</Button>
			</ActionGroup>
		</form>
	);
}
