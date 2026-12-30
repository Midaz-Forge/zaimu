import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormSection } from "@/components/ui/FormSection";
import { NO_REFUND_POLICY, REFUND_POLICY_OPTIONS } from "@/lib/refund-policies";
import { institutionInvoiceSummary } from "./card-rules-summary";
import { optionLabel, OverrideSelect } from "./OverrideSelect";
import { institutionDefaults } from "./profile-rules";
import { CLOSING_OPTIONS, REMAINDER_OPTIONS } from "./rule-options";
import type { InstitutionFormState } from "./types";

const refundOptions = [
	{ label: "Sem padrão - escolher a cada reembolso", special: true, value: NO_REFUND_POLICY },
	...REFUND_POLICY_OPTIONS,
];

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
				pode ser alterada.
			</p>
			<CustomSelect
				disabled={disabled}
				label="Reembolso na mesma fatura da compra"
				onValueChange={value =>
					onChange({
						sameRefundPolicy:
							value === NO_REFUND_POLICY
								? null
								: (value as InstitutionFormState["sameRefundPolicy"]),
					})
				}
				options={refundOptions}
				placeholder="Ex: Sem padrão"
				value={state.sameRefundPolicy ?? NO_REFUND_POLICY}
			/>
			<CustomSelect
				disabled={disabled}
				label="Reembolso em outra fatura"
				onValueChange={value =>
					onChange({
						laterRefundPolicy:
							value === NO_REFUND_POLICY
								? null
								: (value as InstitutionFormState["laterRefundPolicy"]),
					})
				}
				options={refundOptions}
				placeholder="Ex: Sem padrão"
				value={state.laterRefundPolicy ?? NO_REFUND_POLICY}
			/>
		</FormSection>
	);
}
