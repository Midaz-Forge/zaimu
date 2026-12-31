import type { FinancialRateRule } from "@zaimu/finance/financial-indicators";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { NumericField } from "@/components/ui/NumericField";
import { PercentageField } from "@/components/ui/PercentageField";
export function LoanRateFields({
	value,
	onChange,
	idPrefix = "",
	disabled = false,
}: {
	value: FinancialRateRule;
	onChange: (value: FinancialRateRule) => void;
	idPrefix?: string;
	disabled?: boolean;
}) {
	return (
		<>
			<FormFieldRow>
				<CustomSelect
					disabled={disabled}
					label="Indicador financeiro"
					onValueChange={indicator =>
						onChange({
							...value,
							indicator:
								indicator === "FIXED" ? null : (indicator as FinancialRateRule["indicator"]),
							percentage: indicator === "FIXED" ? null : (value.percentage ?? 100),
						})
					}
					options={[
						{ label: "Taxa fixa", value: "FIXED" },
						...(["CDI", "SELIC", "IPCA", "TR"] as const).map(key => ({ label: key, value: key })),
					]}
					placeholder="Ex: IPCA"
					value={value.indicator ?? "FIXED"}
				/>
				{value.indicator && (
					<PercentageField
						disabled={disabled}
						id={`${idPrefix}loan-reference-percent`}
						label="Percentual do indicador"
						onValueChange={v => onChange({ ...value, percentage: Number(v) })}
						placeholder="100%"
						required
						value={String(value.percentage ?? 100)}
					/>
				)}
				<PercentageField
					disabled={disabled}
					id={`${idPrefix}loan-fixed-rate`}
					label="Taxa fixa"
					onValueChange={v => onChange({ ...value, fixedRate: Number(v) })}
					placeholder="1,5%"
					required
					value={String(value.fixedRate ?? 0)}
				/>
				<CustomSelect
					disabled={disabled}
					label="Período da taxa fixa"
					onValueChange={v => onChange({ ...value, fixedPeriod: v as "MONTHLY" | "YEARLY" })}
					options={[
						{ label: "Mensal", value: "MONTHLY" },
						{ label: "Anual", value: "YEARLY" },
					]}
					placeholder="Ex: Mensal"
					value={value.fixedPeriod ?? "MONTHLY"}
				/>
			</FormFieldRow>
			{value.indicator && (
				<>
					<NumericField
						decimalScale={0}
						disabled={disabled}
						id={`${idPrefix}loan-index-lag`}
						label="Defasagem do indicador em meses"
						onValueChange={v => onChange({ ...value, lagMonths: Number(v) })}
						placeholder="1"
						value={String(value.lagMonths ?? 0)}
					/>
					<CheckboxField
						checkboxProps={{
							checked: value.negativeFloor ?? false,
							disabled,
							onCheckedChange: checked =>
								onChange({ ...value, negativeFloor: checked === true }),
						}}
					>
						Limitar correção negativa a zero conforme contrato
					</CheckboxField>
				</>
			)}
			<p className="text-muted-foreground text-xs">
				Percentual do indicador e taxa fixa são compostos. Projeções usam histórico dos últimos cinco
				anos; valores futuros são estimados.
			</p>
		</>
	);
}
