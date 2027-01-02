import { defaultCardRules, type InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import {
	defaultValue,
	describeCardRules,
	loanRulesSummary,
} from "@/components/institution-form/card-rules-summary";
import { ACCOUNT_TYPE_OPTIONS } from "@/lib/account-types";
import { refundPolicyLabel } from "@/lib/refund-policies";

export interface PolicySnapshot {
	accountType: string | null;
	countryCode: string | null;
	currency: string | null;
	effectiveDate: string;
	effectiveUntil: string | null;
	profileName: string | null;
	rules: {
		upToBalance: number | null;
		yieldFixedRate: number | null;
		yieldReferencePercentage: number | null;
		yieldReferenceType: string | null;
	}[];
	yieldPeriod: string | null;
	yieldTaxIds: string[];
	yieldTaxMode: string | null;
	yieldTaxModes: unknown;
	yieldTaxRate: number | null;
}

const CORE_LABELS: Record<string, string> = {
	accountTypes: "Tipos de conta",
	creditInstallmentRemainderOnFirst: "Resto das parcelas",
	creditRefundLaterStatementPolicy: "Reembolso em outra fatura",
	creditRefundSameStatementPolicy: "Reembolso na mesma fatura",
	creditStatementClosingInclusive: "Fechamento da fatura",
	currency: "Moeda",
};

const CARD_RULE_LABELS: Record<string, string> = {
	cardNetwork: "Bandeira padrão",
	cardTiers: "Níveis de cartão",
	cashback: "Recompensa",
	cashbackRules: "Cashback por loja e pagamento",
	cashbackYield: "Rendimento do cashback",
	installmentMode: "Parcelas após troca do vencimento",
	loan: "Empréstimos",
	loanPaymentSameInstitution: "Empréstimos pagos pela própria instituição",
	transitionMode: "Troca do vencimento",
	workingDueDate: "Vencimento em dia útil",
};

const ruleLabel = (key: string) => CARD_RULE_LABELS[key] ?? CORE_LABELS[key] ?? key;

export function conflictTitle(key: string, kind: "POLICY" | "RULE") {
	if (kind === "POLICY") return "Política de rendimento";
	if (key.startsWith("profile.default."))
		return `Perfil Padrão - ${ruleLabel(key.slice("profile.default.".length))}`;
	if (key.startsWith("creditCardRules."))
		return `Regras de cartão - ${ruleLabel(key.slice("creditCardRules.".length))}`;
	return ruleLabel(key);
}

const accountTypesLabel = (value: unknown) =>
	value == null
		? "Padrão (todos os tipos)"
		: !Array.isArray(value) || !value.length
			? "Todos os tipos"
			: ACCOUNT_TYPE_OPTIONS.filter(option => (value as string[]).includes(option.value))
					.map(option => option.label)
					.join(", ");

const percent = (value: number) => `${String(value).replace(".", ",")}%`;

export function conflictValueLabel(conflict: { key: string; kind: "POLICY" | "RULE" }, value: unknown) {
	if (conflict.kind === "POLICY") return "";
	const key = conflict.key.startsWith("profile.default.")
		? conflict.key.slice("profile.default.".length)
		: conflict.key.startsWith("creditCardRules.")
			? conflict.key.slice("creditCardRules.".length)
			: conflict.key;
	switch (key) {
		case "accountTypes":
			return accountTypesLabel(value);
		case "creditStatementClosingInclusive":
			return value ? "Inclusivo" : "Exclusivo";
		case "creditInstallmentRemainderOnFirst":
			return value ? "Concentrado na primeira parcela" : "Distribuído entre as parcelas";
		case "creditRefundSameStatementPolicy":
		case "creditRefundLaterStatementPolicy":
			return value == null
				? defaultValue(refundPolicyLabel(key, value))
				: refundPolicyLabel(key, value);
		case "currency":
			return typeof value === "string" && value ? value : "Padrão";
		case "loan":
			return loanRulesSummary({
				...(defaultCardRules as InstitutionCardRules),
				...(value ? { loan: value as InstitutionCardRules["loan"] } : {}),
			});
		case "loanPaymentSameInstitution":
			return value ? "Somente contas da própria instituição" : "Qualquer conta";
		case "cardTiers": {
			const list = Array.isArray(value) ? value : [];
			return list.length ? (list as string[]).join(", ") : "Nenhum";
		}
		case "cashbackRules": {
			const list = Array.isArray(value) ? value : [];
			if (!list.length) return "Nenhuma regra";
			return describeCardRules({
				...defaultCardRules,
				cashbackRules: list as NonNullable<InstitutionCardRules["cashbackRules"]>,
			})
				.filter(line => line.label.startsWith("Cashback:"))
				.map(line => `${line.label}: ${line.value}`)
				.join("; ");
		}
		case "cashback": {
			const reward = value as InstitutionCardRules["cashback"];
			if (!reward) return "Nenhuma";
			return describeCardRules({ ...defaultCardRules, cashback: reward }).find(
				line => line.label === "Recompensa",
			)?.value;
		}
		default: {
			const line = describeCardRules({
				...defaultCardRules,
				[key]: value,
			} as InstitutionCardRules).find(item => item.label === ruleLabel(key));
			if (line) return line.value;
			if (typeof value === "boolean") return value ? "Sim" : "Não";
			if (value === null || value === undefined) return "Sem valor";
			if (typeof value === "object" && "rate" in value)
				return percent(Number((value as { rate: unknown }).rate));
			return String(value);
		}
	}
}
