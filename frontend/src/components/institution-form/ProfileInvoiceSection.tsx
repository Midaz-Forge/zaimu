import { FormSection } from "@/components/ui/FormSection";
import { REFUND_POLICY_OPTIONS, refundPolicyLabel } from "@/lib/refund-policies";
import { invoiceRulesSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps, profileSummary } from "./profile-rules";
import { CLOSING_OPTIONS, REMAINDER_OPTIONS } from "./rule-options";

const refundOptions = [
	{ label: "Sem padrão - escolher a cada reembolso", special: true, value: null },
	...REFUND_POLICY_OPTIONS,
];

/** Invoice rules a profile can change, one by one. */
export function ProfileInvoiceSection({ disabled, institution, onChange, rules }: ProfileRuleSectionProps) {
	return (
		<FormSection
			summary={profileSummary(
				rules,
				[
					"creditStatementClosingInclusive",
					"creditInstallmentRemainderOnFirst",
					"creditRefundSameStatementPolicy",
					"creditRefundLaterStatementPolicy",
				],
				invoiceRulesSummary({ ...institution, ...rules }),
			)}
			title="Fatura e parcelas"
		>
			<OverrideSelect
				disabled={disabled}
				inherited={optionLabel(CLOSING_OPTIONS, institution.creditStatementClosingInclusive ?? false)}
				label="Data de fechamento da fatura"
				onChange={value => onChange(overrideRule(rules, "creditStatementClosingInclusive", value))}
				options={CLOSING_OPTIONS}
				value={rules?.creditStatementClosingInclusive}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={optionLabel(
					REMAINDER_OPTIONS,
					institution.creditInstallmentRemainderOnFirst ?? false,
				)}
				label="Resto da divisão das parcelas"
				onChange={value => onChange(overrideRule(rules, "creditInstallmentRemainderOnFirst", value))}
				options={REMAINDER_OPTIONS}
				value={rules?.creditInstallmentRemainderOnFirst}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={refundPolicyLabel(institution.creditRefundSameStatementPolicy)}
				label="Reembolso na mesma fatura da compra"
				onChange={value => onChange(overrideRule(rules, "creditRefundSameStatementPolicy", value))}
				options={refundOptions}
				value={rules?.creditRefundSameStatementPolicy}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={refundPolicyLabel(institution.creditRefundLaterStatementPolicy)}
				label="Reembolso em outra fatura"
				onChange={value => onChange(overrideRule(rules, "creditRefundLaterStatementPolicy", value))}
				options={refundOptions}
				value={rules?.creditRefundLaterStatementPolicy}
			/>
		</FormSection>
	);
}
