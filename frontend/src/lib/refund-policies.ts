import { defaultRefundPolicies, type InstitutionRefundPolicy } from "@zaimu/finance/credit-refund";

/** What happens to open installments when a purchase is fully refunded. */
export const REFUND_POLICY_LABELS: Record<InstitutionRefundPolicy, string> = {
	ANTICIPATE_INSTALLMENTS: "Antecipar parcelas futuras",
	CANCEL_FUTURE_INSTALLMENTS: "Cancelar parcelas futuras",
	KEEP_INSTALLMENTS: "Manter parcelas futuras",
};

export const REFUND_POLICY_OPTIONS = (
	Object.entries(REFUND_POLICY_LABELS) as [InstitutionRefundPolicy, string][]
).map(([value, label]) => ({ label, value }));

const DEFAULTS = {
	creditRefundLaterStatementPolicy: defaultRefundPolicies.laterStatementRefundPolicy,
	creditRefundSameStatementPolicy: defaultRefundPolicies.sameStatementRefundPolicy,
};
export type RefundRule = keyof typeof DEFAULTS;

/** Policy a refund starts with: the known one or, without it, the default of that rule. */
export const refundPolicyLabel = (rule: RefundRule, value: unknown) =>
	REFUND_POLICY_LABELS[value as InstitutionRefundPolicy] ?? REFUND_POLICY_LABELS[DEFAULTS[rule]];
