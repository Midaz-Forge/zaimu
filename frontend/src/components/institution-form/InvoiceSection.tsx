import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormSection } from "@/components/ui/FormSection";
import { NO_REFUND_POLICY, REFUND_POLICY_OPTIONS } from "@/lib/refund-policies";
import { invoiceRulesSummary } from "./card-rules-summary";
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
		<FormSection summary={invoiceRulesSummary(institutionDefaults(state))} title="Fatura e parcelas">
			<CustomSelect
				disabled={disabled}
				label="Data de fechamento da fatura"
				onValueChange={value => onChange({ closingInclusive: value === "true" })}
				options={CLOSING_OPTIONS.map(option => ({ ...option, value: String(option.value) }))}
				placeholder="Ex: Exclusiva"
				required
				value={state.closingInclusive === null ? undefined : String(state.closingInclusive)}
			/>
			<CustomSelect
				disabled={disabled}
				label="Resto da divisão das parcelas"
				onValueChange={value => onChange({ remainderOnFirst: value === "true" })}
				options={REMAINDER_OPTIONS.map(option => ({ ...option, value: String(option.value) }))}
				placeholder="Ex: Distribuído entre as parcelas"
				required
				value={state.remainderOnFirst === null ? undefined : String(state.remainderOnFirst)}
			/>
			<p className="text-muted-foreground text-sm">
				Configure o reembolso integral de compras parceladas somente quando a instituição segue uma
				regra conhecida e sem ambiguidade. Cada reembolso ainda pode escolher outra opção.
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
