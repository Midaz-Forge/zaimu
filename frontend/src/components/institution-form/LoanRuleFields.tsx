import { defaultLoanRules, type InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DAY_COUNT_OPTIONS } from "./rule-options";

/**
 * How the lender computes loan schedules. `loan` stays null (unknown: each contract asks) until a value is chosen.
 * The payment rule is independent, so setting it alone does not decide how the schedule is computed.
 */
export function LoanRuleFields({
	onChange,
	value,
}: {
	onChange: (value: InstitutionCardRules) => void;
	value: InstitutionCardRules;
}) {
	const loan = value.loan ?? defaultLoanRules;
	return (
		<div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-2">
			<div className="min-w-48 flex-1">
				<CustomSelect
					label="Contagem dos juros"
					onValueChange={dayCount =>
						onChange({ ...value, loan: { ...loan, dayCount: dayCount as typeof loan.dayCount } })
					}
					options={DAY_COUNT_OPTIONS}
					placeholder="Ex: Dias corridos"
					value={loan.dayCount}
				/>
			</div>
			<CheckboxField
				checkboxProps={{
					checked: loan.workingDueDate,
					onCheckedChange: checked =>
						onChange({ ...value, loan: { ...loan, workingDueDate: checked === true } }),
				}}
				className="whitespace-nowrap"
			>
				Vencimento em dia útil
			</CheckboxField>
			<CheckboxField
				checkboxProps={{
					checked: value.loanPaymentSameInstitution === true,
					onCheckedChange: checked =>
						onChange({ ...value, loanPaymentSameInstitution: checked === true || undefined }),
				}}
			>
				Pagamento só por contas da própria instituição
			</CheckboxField>
		</div>
	);
}
