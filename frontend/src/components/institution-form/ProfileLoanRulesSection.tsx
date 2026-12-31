import {
	defaultLoanRules,
	type InstitutionLoanRules,
	mergeProfileRules,
} from "@zaimu/finance/institution-card-rules";
import { FormSection } from "@/components/ui/FormSection";
import { loanRulesSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import {
	overrideLoanRules,
	overrideRule,
	type ProfileRuleSectionProps,
	profileSummary,
} from "./profile-rules";
import { DAY_COUNT_OPTIONS, QUOTE_ROUNDING_OPTIONS, YES_NO_OPTIONS } from "./rule-options";

const DEFAULT_DAY_COUNT = optionLabel(DAY_COUNT_OPTIONS, defaultLoanRules.dayCount);
/** Drops the institution's conventions for this profile: the contract starts from the default and can change it. */
const UNKNOWN = `Sem regra fixa (começa em ${DEFAULT_DAY_COUNT.toLowerCase()})`;
const dayCountOptions: {
	label: string;
	special?: boolean;
	value: InstitutionLoanRules["dayCount"] | null;
}[] = [{ label: UNKNOWN, special: true, value: null }, ...DAY_COUNT_OPTIONS];

/** Loan conventions a profile can change, one by one. */
export function ProfileLoanRulesSection({ disabled, institution, onChange, rules }: ProfileRuleSectionProps) {
	const own = rules?.loan;
	const setLoan = (changes: Partial<InstitutionLoanRules>) =>
		onChange(overrideLoanRules(rules, changes, !!institution.loan));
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
				inherited={optionLabel(
					DAY_COUNT_OPTIONS,
					institution.loan?.dayCount ?? defaultLoanRules.dayCount,
				)}
				label="Contagem dos juros"
				onChange={value =>
					value === null
						? onChange(overrideRule(rules, "loan", null))
						: setLoan({ dayCount: value })
				}
				options={dayCountOptions}
				value={own === null ? null : own?.dayCount}
			/>
			{own !== null && (institution.loan || own?.dayCount) && (
				<OverrideSelect
					disabled={disabled}
					inherited={institution.loan?.workingDueDate ? "Sim" : "Não"}
					label="Vencimento em dia útil"
					onChange={value => setLoan({ workingDueDate: value })}
					options={YES_NO_OPTIONS}
					value={own?.workingDueDate}
				/>
			)}
			{own !== null && (institution.loan || own?.dayCount) && (
				<OverrideSelect
					disabled={disabled}
					inherited={optionLabel(
						QUOTE_ROUNDING_OPTIONS,
						institution.loan?.quoteRounding ?? "PER_INSTALLMENT",
					)}
					label="Arredondamento da antecipação"
					onChange={value => setLoan({ quoteRounding: value })}
					options={QUOTE_ROUNDING_OPTIONS}
					value={own?.quoteRounding}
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
