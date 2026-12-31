import { FormSection } from "@/components/ui/FormSection";
import { REFUND_POLICY_OPTIONS, refundPolicyLabel, type RefundRule } from "@/lib/refund-policies";
import { invoiceRulesSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { overrideRule, type ProfileRuleSectionProps, profileSummary } from "./profile-rules";
import { CLOSING_OPTIONS, REMAINDER_OPTIONS } from "./rule-options";

/** `null` drops the institution's rule for this profile: the refund starts from the default and can change it. */
const refundOptions = (rule: RefundRule) => [
	{
		label: `Sem regra fixa (começa em ${refundPolicyLabel(rule, null).toLowerCase()})`,
		special: true,
		value: null,
	},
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
				inherited={refundPolicyLabel(
					"creditRefundSameStatementPolicy",
					institution.creditRefundSameStatementPolicy,
				)}
				label="Reembolso na mesma fatura da compra"
				onChange={value => onChange(overrideRule(rules, "creditRefundSameStatementPolicy", value))}
				options={refundOptions("creditRefundSameStatementPolicy")}
				value={rules?.creditRefundSameStatementPolicy}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={refundPolicyLabel(
					"creditRefundLaterStatementPolicy",
					institution.creditRefundLaterStatementPolicy,
				)}
				label="Reembolso em outra fatura"
				onChange={value => onChange(overrideRule(rules, "creditRefundLaterStatementPolicy", value))}
				options={refundOptions("creditRefundLaterStatementPolicy")}
				value={rules?.creditRefundLaterStatementPolicy}
			/>
		</FormSection>
	);
}
