import { FormSection } from "@/components/ui/FormSection";
import { REFUND_POLICY_OPTIONS, refundPolicyLabel } from "@/lib/refund-policies";
import { institutionInvoiceSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { institutionDefaults } from "./profile-rules";
import { CLOSING_OPTIONS, REMAINDER_OPTIONS } from "./rule-options";
import type { InstitutionFormState } from "./types";

export function InvoiceSection({
	disabled,
	onChange,
	state,
}: {
	disabled: boolean;
	onChange: (patch: Partial<InstitutionFormState>) => void;
	state: InstitutionFormState;
}) {
	return (
		<FormSection
			summary={institutionInvoiceSummary(institutionDefaults(state))}
			title="Fatura e parcelas"
		>
			<OverrideSelect
				disabled={disabled}
				inherited={optionLabel(CLOSING_OPTIONS, false)}
				label="Data de fechamento da fatura"
				onChange={value => onChange({ closingInclusive: value ?? null })}
				options={CLOSING_OPTIONS}
				value={state.closingInclusive ?? undefined}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={optionLabel(REMAINDER_OPTIONS, false)}
				label="Resto da divisão das parcelas"
				onChange={value => onChange({ remainderOnFirst: value ?? null })}
				options={REMAINDER_OPTIONS}
				value={state.remainderOnFirst ?? undefined}
			/>
			<p className="text-muted-foreground text-sm">
				Configure o reembolso integral de compras parceladas somente quando a instituição segue uma
				regra conhecida e sem ambiguidade. Quando definida, a regra vale para todo reembolso e não
				pode ser alterada; o padrão apenas vem preenchido e pode ser trocado em cada reembolso.
			</p>
			<OverrideSelect
				disabled={disabled}
				inherited={refundPolicyLabel("creditRefundSameStatementPolicy", null)}
				label="Reembolso na mesma fatura da compra"
				onChange={value => onChange({ sameRefundPolicy: value ?? null })}
				options={REFUND_POLICY_OPTIONS}
				value={state.sameRefundPolicy ?? undefined}
			/>
			<OverrideSelect
				disabled={disabled}
				inherited={refundPolicyLabel("creditRefundLaterStatementPolicy", null)}
				label="Reembolso em outra fatura"
				onChange={value => onChange({ laterRefundPolicy: value ?? null })}
				options={REFUND_POLICY_OPTIONS}
				value={state.laterRefundPolicy ?? undefined}
			/>
		</FormSection>
	);
}
