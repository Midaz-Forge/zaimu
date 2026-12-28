import type { InstitutionYieldPolicy } from "~/modules/accounts/domain/calculate-financial-account-yields";
import { queryRaw } from "~/shared/infra/sql";
import { getFinancialInstitutionYieldPolicies } from "./get-financial-institution-yield-policies";

interface InstitutionProfileContext {
	cardRulesProfiles: import("@zaimu/finance/institution-card-rules").CardRulesProfile[];
	historicalYieldSettings: import("@zaimu/finance/projected-yield").HistoricalYieldSettings | null;
	legacyYieldCalendar: import("@zaimu/finance/projected-yield").LegacyYieldCalendar | null;
	accountId: string;
	accountProfileChanges: import("@zaimu/finance/projected-yield").AccountProfileChange[];
	legacyInstitutionId: string | null;
	legacyInstitutionYieldPolicies?: InstitutionYieldPolicy[];
	defaultInstitutionProfileId: string | null;
	globalRulesFrom: Date | null;
	institutionProfileChanges: { profileId: string; effectiveDate: string }[];
}

/** Load per-user selections, never another user's institution profile history. */
export async function getInstitutionProfileContext(accountIds: string[]) {
	if (!accountIds.length) return new Map<string, InstitutionProfileContext>();
	const rows = await queryRaw<InstitutionProfileContext & Record<string, unknown>>(
		`SELECT to_jsonb(a)->'transferredProfileContext' AS "transferredProfileContext", a.id AS "accountId", COALESCE((SELECT json_agg(json_build_object('id',p.id,'isDefault',p."isDefault",'creditCardRules',p."creditCardRules")) FROM "FinancialInstitutionProfile" p WHERE p."institutionId"=a."institutionId"),'[]'::json) AS "cardRulesProfiles", a."historicalYieldSettings", a."legacyYieldCalendar", COALESCE(a."legacyInstitutionId",CASE WHEN i."status" <> 'APPROVED' THEN a."institutionId" END) AS "legacyInstitutionId", p.id AS "defaultInstitutionProfileId", l."globalRulesFrom",
	COALESCE((SELECT json_agg(json_build_object('profileId', c."profileId", 'effectiveDate', c."effectiveDate") ORDER BY c."effectiveDate")
	FROM "UserInstitutionProfileChange" c WHERE c."linkId" = l.id), '[]'::json) AS "institutionProfileChanges",
	COALESCE((SELECT json_agg(json_build_object('effectiveDate', c."effectiveDate", 'institutionProfileId', c."institutionProfileId", 'name', COALESCE(personal."name", institutional."name"),
	'settings', CASE WHEN personal."id" IS NOT NULL THEN json_build_object('yieldFixedRate', personal."yieldFixedRate", 'yieldPeriod', personal."yieldPeriod", 'yieldReferencePercentage', personal."yieldReferencePercentage", 'yieldReferenceType', personal."yieldReferenceType", 'yieldTaxIds', personal."yieldTaxIds", 'yieldTaxModes', personal."yieldTaxModes", 'yieldTaxRate', personal."yieldTaxRate") END) ORDER BY c."effectiveDate")
	FROM "FinancialAccountProfileChange" c LEFT JOIN "YieldProfile" personal ON personal."id" = c."yieldProfileId" LEFT JOIN "FinancialInstitutionProfile" institutional ON institutional."id" = c."institutionProfileId"
	WHERE c."financialAccountId" = a.id), '[]'::json) AS "accountProfileChanges"
	FROM "FinancialAccount" a
	LEFT JOIN "FinancialInstitution" i ON i."id"=a."institutionId"
	LEFT JOIN "UserFinancialInstitution" l ON l."userId" = a."userId" AND l."institutionId" = a."institutionId"
	LEFT JOIN "FinancialInstitutionProfile" p ON p."institutionId" = a."institutionId" AND p."isDefault" = true
	WHERE a.id = ANY($1)`,
		[accountIds],
	);
	const policies = await getFinancialInstitutionYieldPolicies([
		...new Set(rows.flatMap(row => (row.legacyInstitutionId ? [row.legacyInstitutionId] : []))),
	]);
	return new Map(
		rows.map(row => [
			row.accountId,
			{
				...row,
				...(row.transferredProfileContext as Partial<InstitutionProfileContext> | null),
				// The timeline moves with the account, so the transfer snapshot never hides later changes.
				accountProfileChanges: row.accountProfileChanges,
				legacyInstitutionYieldPolicies:
					(row.transferredProfileContext as Partial<InstitutionProfileContext> | null)
						?.legacyInstitutionYieldPolicies ??
					(row.legacyInstitutionId
						? policies
								.get(row.legacyInstitutionId)
								?.map(policy => ({ ...policy, profileId: null }))
						: undefined),
			},
		]),
	);
}
