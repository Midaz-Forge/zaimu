import type {
	InstitutionCardRules,
	InstitutionInvoiceRules,
	InstitutionLoanRules,
	InstitutionProfileRules,
} from "@zaimu/finance/institution-card-rules";
import type { InstitutionFormState } from "./types";

/** Everything a profile can inherit from its institution. */
export type InstitutionDefaults = InstitutionCardRules & InstitutionInvoiceRules;

export interface ProfileRuleSectionProps {
	disabled: boolean;
	/** Values the profile follows while it changes nothing. */
	institution: InstitutionDefaults;
	/** `null` when the profile changes nothing. */
	onChange: (rules: InstitutionProfileRules | null) => void;
	rules: InstitutionProfileRules | null;
}

/** Institution rules as they are in the form, including changes not saved yet. */
export const institutionDefaults = (state: InstitutionFormState): InstitutionDefaults => ({
	...state.rules,
	creditInstallmentRemainderOnFirst: state.remainderOnFirst,
	creditRefundLaterStatementPolicy: state.laterRefundPolicy,
	creditRefundSameStatementPolicy: state.sameRefundPolicy,
	creditStatementClosingInclusive: state.closingInclusive,
});

/** Sets one rule of a profile; `undefined` returns it to the institution default. */
export function overrideRule<Key extends keyof InstitutionProfileRules>(
	rules: InstitutionProfileRules | null,
	key: Key,
	value: InstitutionProfileRules[Key] | undefined,
): InstitutionProfileRules | null {
	const { [key]: _, ...rest } = rules ?? {};
	const next = value === undefined ? rest : { ...rest, [key]: value };
	return Object.keys(next).length ? (next as InstitutionProfileRules) : null;
}

/** Changes some loan conventions of a profile, keeping its others; `undefined` returns one to the institution. */
export function overrideLoanRules(
	rules: InstitutionProfileRules | null,
	changes: Partial<InstitutionLoanRules>,
	institutionKnown: boolean,
): InstitutionProfileRules | null {
	const loan = Object.fromEntries(
		Object.entries({ ...rules?.loan, ...changes }).filter(([, value]) => value !== undefined),
	) as Partial<InstitutionLoanRules>;
	// Without a day count from either side the conventions stay unknown.
	const known = institutionKnown || loan.dayCount !== undefined;
	return overrideRule(rules, "loan", known && Object.keys(loan).length ? loan : undefined);
}

/** Section summary: the value in effect, saying when none of its rules differ from the institution. */
export const profileSummary = (
	rules: InstitutionProfileRules | null,
	keys: (keyof InstitutionProfileRules)[],
	summary: string,
) => (keys.some(key => rules?.[key] !== undefined) ? summary : `Padrão da instituição: ${summary}`);
