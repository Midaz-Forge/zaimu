import {
	type InstitutionCardRules,
	resolveInstitutionCardRules,
} from "@zaimu/finance/institution-card-rules";

type LenderRules = Parameters<typeof resolveInstitutionCardRules>[0] & {
	cardRulesProfiles?: Parameters<typeof resolveInstitutionCardRules>[1];
};

/** True when the lender only accepts loan payments from accounts at the lender itself. */
export const lenderRequiresOwnAccount = (lender: LenderRules | null | undefined) =>
	Boolean(
		lender &&
		(resolveInstitutionCardRules(lender, lender.cardRulesProfiles) satisfies InstitutionCardRules)
			.loanPaymentSameInstitution,
	);

/** Accounts a loan can be paid from, following the lender's rule. */
export const loanPaymentAccounts = <T extends { institutionId?: string | null; type: string }>(
	accounts: readonly T[],
	institutionId: string | null | undefined,
	lender: LenderRules | null | undefined,
) => {
	const ownOnly = lenderRequiresOwnAccount(lender);
	return accounts.filter(
		row =>
			["CASH", "CHECKING", "SAVINGS", "INVESTMENT"].includes(row.type) &&
			(!ownOnly || row.institutionId === institutionId),
	);
};
