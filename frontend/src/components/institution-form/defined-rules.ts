import { isRuleDefined } from "@zaimu/finance/institution-card-rules";
import type { InstitutionFormSource } from "./types";

type Rule = Parameters<typeof isRuleDefined>[1];
const RULE_LABELS: { label: string; rules: Rule[] }[] = [
	{ label: "fechamento da fatura", rules: ["creditStatementClosingInclusive"] },
	{ label: "resto das parcelas", rules: ["creditInstallmentRemainderOnFirst"] },
	{ label: "reembolso", rules: ["creditRefundSameStatementPolicy", "creditRefundLaterStatementPolicy"] },
	{ label: "bandeira", rules: ["cardNetwork"] },
	{ label: "níveis de cartão", rules: ["cardTiers"] },
	{ label: "troca do vencimento", rules: ["transitionMode", "installmentMode"] },
	{ label: "vencimento em dia útil", rules: ["workingDueDate"] },
	{ label: "recompensa", rules: ["cashback"] },
	{ label: "cashback", rules: ["cashbackRules", "cashbackYield"] },
	{ label: "empréstimos", rules: ["loan", "loanPaymentSameInstitution"] },
];

/** Labels of the rules known for an institution; every other one follows the default. */
export function definedRuleLabels(institution: InstitutionFormSource) {
	const known = { ...institution.creditCardRules, ...institution };
	return [
		...(institution.accountTypes == null ? [] : ["tipos de conta"]),
		...RULE_LABELS.filter(({ rules }) => rules.some(rule => isRuleDefined(known, rule))).map(
			({ label }) => label,
		),
	];
}
