import { calendarCycles, type CardCalendarPeriod } from "@zaimu/finance/credit-card";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DateField } from "@/components/ui/DateField";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { formatLocalDate } from "@/lib/date";

export type CardCalendarChangeMode = CardCalendarPeriod["transitionMode"] | "CORRECTION";

const applyingOptions = [
	{ label: "Permitir ciclo extra no mês", value: "EXTRA_CYCLE" },
	{ label: "Próximo ciclo mensal", value: "NEXT_CYCLE" },
	{ label: "Correção de informação (sem novo ciclo)", value: "CORRECTION" },
];

export function CardCalendarTransitionFields({
	mode,
	value,
	onChange,
	onModeChange,
}: {
	mode: CardCalendarChangeMode;
	value: CardCalendarPeriod;
	onChange: (value: CardCalendarPeriod) => void;
	onModeChange: (mode: CardCalendarChangeMode) => void;
}) {
	const cycles = calendarCycles(
		{ ...value, calendarHistory: [value] },
		value.firstStatementDate,
		`${Number(value.firstStatementDate.slice(0, 4)) + 1}-12-31`,
	).slice(0, 3);
	const applyingSelect = (
		<CustomSelect
			label="Aplicar mudança"
			onValueChange={next => onModeChange(next as CardCalendarChangeMode)}
			options={applyingOptions}
			placeholder="Ex: Próximo ciclo mensal"
			value={mode}
		/>
	);
	return (
		<div className="space-y-4 rounded-lg border p-4">
			<p className="font-medium">Troca do calendário da fatura</p>
			{mode === "CORRECTION" ? (
				<>
					{applyingSelect}
					<p className="text-muted-foreground text-sm">
						Corrige fechamento e vencimento sem gerar um novo ciclo e sem alterar faturas,
						pagamentos ou compras já registrados.
					</p>
				</>
			) : (
				<>
					<FormFieldRow className="sm:grid-cols-2">
						<DateField
							id="calendar-effective"
							label="Vigência"
							name="calendar-effective"
							onValueChange={effectiveDate => onChange({ ...value, effectiveDate })}
							required
							value={value.effectiveDate}
						/>
						{applyingSelect}
					</FormFieldRow>
					<FormFieldRow className="sm:grid-cols-2">
						<DateField
							id="calendar-first-closing"
							label="Primeiro fechamento"
							name="calendar-first-closing"
							onValueChange={firstStatementDate => onChange({ ...value, firstStatementDate })}
							required
							value={value.firstStatementDate}
						/>
						<DateField
							id="calendar-first-due"
							label="Primeiro vencimento"
							name="calendar-first-due"
							onValueChange={firstDueDate => onChange({ ...value, firstDueDate })}
							required
							value={value.firstDueDate}
						/>
					</FormFieldRow>
					<CustomSelect
						label="Parcelas na transição"
						onValueChange={installmentMode =>
							onChange({
								...value,
								installmentMode: installmentMode as CardCalendarPeriod["installmentMode"],
							})
						}
						options={[
							{ label: "Uma parcela por ciclo", value: "PER_CYCLE" },
							{ label: "Uma parcela por mês", value: "PER_MONTH" },
						]}
						placeholder="Ex: Uma parcela por ciclo"
						value={value.installmentMode}
					/>
					<div aria-live="polite" className="text-muted-foreground space-y-1 text-sm">
						<p>Próximas faturas - fechamento / vencimento</p>
						{cycles.map(cycle => (
							<p key={cycle.statementDate}>
								{formatLocalDate(cycle.statementDate)} / {formatLocalDate(cycle.dueDate)}
							</p>
						))}
					</div>
				</>
			)}
		</div>
	);
}
