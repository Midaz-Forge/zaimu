import { outstandingLoanSchedule } from "@zaimu/finance/loan-contract";
import type { PlannerInput, PlannerScenario, PlannerTransfer } from "@zaimu/finance/loan-planner";
import { useState } from "react";
import { LuCalculator, LuPlus, LuTrash2 } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DateField } from "@/components/ui/DateField";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { FormSection } from "@/components/ui/FormSection";
import { NumericField } from "@/components/ui/NumericField";
import { formatLocalDate } from "@/lib/date";
import { showToast } from "@/stores";
import { InstallmentCountField } from "./InstallmentCountField";
import { LoanPlannerTransfers } from "./LoanPlannerTransfers";
export function LoanPlannerManualScenario({
	input,
	names,
	loanNames,
	accountId,
	operations,
	onOperations,
	transfers,
	onTransfers,
	pending,
	onRun,
}: {
	input: PlannerInput;
	names: Record<string, string>;
	loanNames: Record<string, string>;
	accountId: string;
	operations: PlannerScenario["operations"];
	onOperations: (rows: PlannerScenario["operations"]) => void;
	transfers: PlannerTransfer[];
	onTransfers: (rows: PlannerTransfer[]) => void;
	pending: boolean;
	onRun: (scenario: PlannerScenario) => void;
}) {
	const [loanId, setLoanId] = useState(input.loans[0]?.book.loanId ?? "");
	const [date, setDate] = useState(input.from);
	const [mode, setMode] = useState<"FRONT" | "BACK">("BACK");
	const [count, setCount] = useState("1");
	const [repetitions, setRepetitions] = useState("1");
	const [every, setEvery] = useState("1");
	const selectedLoan = input.loans.find(row => row.book.loanId === loanId);
	// Installments due before the operation are paid on schedule first.
	const remaining = selectedLoan
		? outstandingLoanSchedule(selectedLoan.book).filter(row => row.dueDate >= date).length
		: 0;
	const add = () => {
		onOperations([
			...operations,
			{
				accountId,
				input: {
					count: Number(count),
					date,
					mode: Number(count) >= remaining ? "PAYOFF" : mode,
				},
				loanId,
				repeatEveryMonths: Number(every),
				repetitions: Number(repetitions),
			},
		]);
		showToast("Operação adicionada ao cenário", "info");
	};
	return (
		<FormSection
			summary={`${operations.length} operações e ${transfers.length} transferências`}
			title="Montar cenário manual"
		>
			<FormFieldRow>
				<CustomSelect
					label="Empréstimo"
					onValueChange={setLoanId}
					options={input.loans
						.filter(row => input.eligibleLoanIds?.includes(row.book.loanId))
						.map(row => ({
							label: loanNames[row.book.loanId] ?? "Empréstimo",
							value: row.book.loanId,
						}))}
					placeholder="Ex: Financiamento"
					searchable
					value={loanId}
				/>
				<CustomSelect
					label="Antecipação"
					onValueChange={v => setMode(v as typeof mode)}
					options={[
						{ label: "Primeiras parcelas", value: "FRONT" },
						{ label: "Últimas parcelas", value: "BACK" },
					]}
					placeholder="Ex: Últimas parcelas"
					value={mode}
				/>
				<DateField
					id="planner-operation-date"
					label="Data da antecipação"
					name="planner-operation-date"
					onValueChange={setDate}
					value={date}
				/>
			</FormFieldRow>
			<InstallmentCountField
				id="planner-count"
				onValueChange={setCount}
				remaining={remaining}
				value={count}
			/>
			<FormFieldRow>
				<NumericField
					decimalScale={0}
					id="planner-repetitions"
					label="Número de repetições"
					onValueChange={setRepetitions}
					placeholder="12"
					value={repetitions}
				/>
				<NumericField
					decimalScale={0}
					id="planner-interval"
					label="Intervalo em meses"
					onValueChange={setEvery}
					placeholder="1"
					value={every}
				/>
			</FormFieldRow>
			<ActionGroup>
				<Button
					disabled={!loanId || !accountId || !remaining || !(Number(count) > 0)}
					onClick={add}
					variant="outline"
				>
					<LuPlus />
					Adicionar operação
				</Button>
			</ActionGroup>
			{operations.map((row, index) => (
				<div className="flex flex-wrap justify-between gap-2 rounded-xl border p-3" key={index}>
					<span>
						{loanNames[row.loanId]} - {formatLocalDate(row.input.date)} -{" "}
						{row.input.mode === "PAYOFF"
							? "Quitação"
							: row.input.mode === "REDUCE_TERM"
								? "Reduzir prazo"
								: row.input.mode === "REDUCE_PAYMENT"
									? "Reduzir prestação"
									: "Antecipar parcelas"}
					</span>
					<Button
						onClick={() => {
							onOperations(operations.filter((_, i) => i !== index));

							showToast("Operação removida do cenário", "info");
						}}
						variant="outline"
					>
						<LuTrash2 />
						Remover
					</Button>
				</div>
			))}
			<LoanPlannerTransfers
				accounts={input.accounts}
				from={input.from}
				names={names}
				onChange={v => {
					onTransfers(v);
				}}
				value={transfers}
			/>
			<ActionGroup>
				<Button
					disabled={pending}
					onClick={() => onRun({ id: "manual", name: "Cenário manual", operations, transfers })}
					variant="outline"
				>
					<LuCalculator />
					Simular cenário manual
				</Button>
			</ActionGroup>
		</FormSection>
	);
}
