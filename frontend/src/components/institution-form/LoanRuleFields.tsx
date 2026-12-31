import { defaultLoanRules, type InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { DAY_COUNT_OPTIONS, QUOTE_ROUNDING_OPTIONS, YES_NO_OPTIONS } from "./rule-options";

/**
 * How the lender computes loan schedules. `loan` stays unset (unknown: each contract asks, starting from the default) until a value is chosen.
 * The payment rule is independent, so setting it alone does not decide how the schedule is computed.
 */
export function LoanRuleFields({
	onChange,
	value,
}: {
	onChange: (value: InstitutionCardRules) => void;
	value: InstitutionCardRules;
}) {
	const { loan } = value;
	return (
		<div className="grid min-w-0 gap-4">
			<OverrideSelect
				inherited={optionLabel(DAY_COUNT_OPTIONS, defaultLoanRules.dayCount)}
				label="Contagem dos juros"
				onChange={dayCount =>
					onChange({ ...value, loan: dayCount && { ...defaultLoanRules, ...loan, dayCount } })
				}
				options={DAY_COUNT_OPTIONS}
				value={loan?.dayCount}
			/>
			{loan && (
				<CheckboxField
					checkboxProps={{
						checked: loan.workingDueDate,
						onCheckedChange: checked =>
							onChange({ ...value, loan: { ...loan, workingDueDate: checked === true } }),
					}}
				>
					Vencimento em dia útil
				</CheckboxField>
			)}
			{loan && (
				<OverrideSelect
					inherited="Por parcela"
					label="Arredondamento da antecipação"
					onChange={quoteRounding => {
						const { quoteRounding: _, ...rest } = loan;
						onChange({ ...value, loan: { ...rest, ...(quoteRounding && { quoteRounding }) } });
					}}
					options={QUOTE_ROUNDING_OPTIONS}
					value={loan.quoteRounding}
				/>
			)}
			<OverrideSelect
				inherited="Não"
				label="Pagamento só por contas da própria instituição"
				onChange={loanPaymentSameInstitution => onChange({ ...value, loanPaymentSameInstitution })}
				options={YES_NO_OPTIONS}
				value={value.loanPaymentSameInstitution}
			/>
		</div>
	);
}
