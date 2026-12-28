import { type InstitutionLoanRules, mergeProfileRules } from "@zaimu/finance/institution-card-rules";
import { FormSection } from "@/components/ui/FormSection";
import { loanRulesSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps, profileSummary } from "./profile-rules";
import { DAY_COUNT_OPTIONS, YES_NO_OPTIONS } from "./rule-options";

const UNKNOWN = "Desconhecida: cada contrato informa";
const dayCountOptions: {
	label: string;
	special?: boolean;
	value: InstitutionLoanRules["dayCount"] | null;
}[] = [{ label: UNKNOWN, special: true, value: null }, ...DAY_COUNT_OPTIONS];

/** Loan conventions a profile can change, one by one. */
export function ProfileLoanRulesSection({ disabled, institution, onChange, rules }: ProfileRuleSectionProps) {
	const own = rules?.loan;
	const setLoan = (dayCount?: InstitutionLoanRules["dayCount"], workingDueDate?: boolean) => {
		// Without a day count from either side the conventions stay unknown.
		const known = dayCount !== undefined || !!institution.loan;
		const loan = {
			...(dayCount !== undefined && { dayCount }),
			...(known && workingDueDate !== undefined && { workingDueDate }),
		};
		onChange(overrideRule(rules, "loan", Object.keys(loan).length ? loan : undefined));
	};
	return (
		<FormSection
			summary={profileSummary(
				rules,
				["loan", "loanPaymentSameInstitution"],
				loanRulesSummary(mergeProfileRules(institution, rules)),
			)}
			title="Empréstimos"
		>
			<OverrideSelect
				disabled={disabled}
				inherited={
					institution.loan ? optionLabel(DAY_COUNT_OPTIONS, institution.loan.dayCount) : UNKNOWN
				}
				label="Contagem dos juros"
				onChange={value =>
					value === null
						? onChange(overrideRule(rules, "loan", null))
						: setLoan(value, own?.workingDueDate)
				}
				options={dayCountOptions}
				value={own === null ? null : own?.dayCount}
			/>
			{own !== null && (institution.loan || own?.dayCount) && (
				<OverrideSelect
					disabled={disabled}
					inherited={institution.loan?.workingDueDate ? "Sim" : "Não"}
					label="Vencimento em dia útil"
					onChange={value => setLoan(own?.dayCount, value)}
					options={YES_NO_OPTIONS}
					value={own?.workingDueDate}
				/>
			)}
			<OverrideSelect
				disabled={disabled}
				inherited={institution.loanPaymentSameInstitution ? "Sim" : "Não"}
				label="Pagamento só por contas da própria instituição"
				onChange={value => onChange(overrideRule(rules, "loanPaymentSameInstitution", value))}
				options={YES_NO_OPTIONS}
				value={rules?.loanPaymentSameInstitution}
			/>
		</FormSection>
	);
}
