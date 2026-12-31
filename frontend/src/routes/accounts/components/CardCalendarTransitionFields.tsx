import { calendarCycles, type CardCalendarPeriod } from "@zaimu/finance/credit-card";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DateField } from "@/components/ui/DateField";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { formatLocalDate } from "@/lib/date";

const applyingOptions = [
	{ label: "Permitir ciclo extra no mês", value: "EXTRA_CYCLE" },
	{ label: "Próximo ciclo mensal", value: "NEXT_CYCLE" },
];

export function CardCalendarTransitionFields({
	correction,
	value,
	onChange,
	onCorrectionChange,
}: {
	correction: boolean;
	value: CardCalendarPeriod;
	onChange: (value: CardCalendarPeriod) => void;
	onCorrectionChange: (checked: boolean) => void;
}) {
	const cycles = calendarCycles(
		{ ...value, calendarHistory: [value] },
		value.firstStatementDate,
		`${Number(value.firstStatementDate.slice(0, 4)) + 1}-12-31`,
	).slice(0, 3);
	return (
		<div className="space-y-4 rounded-lg border p-4">
			<p className="font-medium">Troca do calendário da fatura</p>
			<CheckboxField
				align="start"
				checkboxProps={{
					checked: correction,
					id: "calendar-no-new-statement",
					onCheckedChange: checked => onCorrectionChange(checked === true),
				}}
			>
				<span>Não gerar nova fatura</span>
			</CheckboxField>
			{correction ? (
				<p className="text-muted-foreground text-sm">
					Corrige fechamento e vencimento sem criar nova fatura e sem alterar faturas, pagamentos ou
					compras já registrados.
				</p>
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
						<CustomSelect
							label="Aplicar mudança"
							onValueChange={transitionMode =>
								onChange({
									...value,
									transitionMode: transitionMode as CardCalendarPeriod["transitionMode"],
								})
							}
							options={applyingOptions}
							placeholder="Ex: Próximo ciclo mensal"
							value={value.transitionMode}
						/>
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
