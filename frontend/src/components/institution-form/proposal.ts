import {
	defaultCardRules,
	type InstitutionCardRules,
	type InstitutionProfileRules,
	rewardYieldRate,
} from "@zaimu/finance/institution-card-rules";
import { INSTITUTION_ACCOUNT_TYPE_OPTIONS, offeredAccountTypes } from "@/lib/account-types";
import { OPEN_START } from "@/routes/accounts/components/InstitutionYieldDialog/policy-selection";
import type {
	ExistingProfile,
	InstitutionFormSource,
	InstitutionFormState,
	InstitutionProposalBody,
	PolicyDraft,
} from "./types";

export const DEFAULT_PROFILE_NAME = "Padrão";

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(item => b.includes(item));
type Rules = InstitutionCardRules | InstitutionProfileRules | null | undefined;
// Returning a rule to the default and choosing it again moves its key to the end.
const rulesText = (rules: Rules) =>
	JSON.stringify(
		Object.entries(rules ?? {})
			// A rule returned to the default keeps its key unset, which never travels.
			.filter(([, value]) => value !== undefined)
			.toSorted(([left], [right]) => left.localeCompare(right)),
	);
const sameRules = (a: Rules, b: Rules) => rulesText(a) === rulesText(b);

export const parseAliases = (aliases: string) =>
	aliases
		.split(",")
		.map(alias => alias.trim())
		.filter(Boolean);

/** Discovered by bank sync and awaiting supervision: any edit, or none, confirms it. */
export const isReservedInstitution = (institution?: InstitutionFormSource) =>
	institution?.status === "RESERVED";

/** Types stated for the institution (cash has no institution); `null` while it follows the default. */
const formAccountTypes = (institution?: InstitutionFormSource) =>
	institution?.accountTypes == null
		? null
		: offeredAccountTypes(institution).filter(type => type !== "CASH");

/** Types offered in practice: following the default means every type. */
export const effectiveAccountTypes = (state: InstitutionFormState): string[] =>
	state.accountTypes ?? INSTITUTION_ACCOUNT_TYPE_OPTIONS.map(option => option.value);

const sameTypes = (a: string[] | null, b: string[] | null) => (a && b ? sameSet(a, b) : a === b);

export function initialFormState(institution?: InstitutionFormSource): InstitutionFormState {
	return {
		accountTypes: formAccountTypes(institution),
		aliases: (institution?.aliases ?? []).join(", "),
		closingInclusive: institution?.creditStatementClosingInclusive ?? null,
		countries: institution?.operatingCountryCodes ?? [],
		currency: institution?.currency ?? "",
		laterRefundPolicy: institution?.creditRefundLaterStatementPolicy ?? null,
		name: institution?.name ?? "",
		newProfiles: [],
		policies: [],
		profileNames: {},
		profileRules: {},
		remainderOnFirst: institution?.creditInstallmentRemainderOnFirst ?? null,
		removedPolicies: [],
		rules: institution?.creditCardRules ?? defaultCardRules,
		sameRefundPolicy: institution?.creditRefundSameStatementPolicy ?? null,
	};
}

/** Maps a policy draft to the proposal policy entry; the profile is referenced by id or by new profile name. */
export function policyDraftBody(
	draft: PolicyDraft,
): NonNullable<InstitutionProposalBody["policies"]>[number] {
	const { policy } = draft;
	const { requestedEffectiveDate, yieldTaxIds } = policy;
	return {
		accountType: policy.accountType ?? undefined,
		countryCode: policy.countryCode ?? undefined,
		effectiveDate: (requestedEffectiveDate ?? policy.effectiveDate).slice(0, 10) || OPEN_START,
		effectiveUntil: policy.effectiveUntil ?? undefined,
		profileId: draft.profileId,
		profileName: draft.profileName,
		replacesEffectiveDate: policy.replacesEffectiveDate,
		rules: policy.rules.map(rule => ({ ...rule, upToBalance: rule.upToBalance ?? null })),
		yieldPeriod: policy.yieldPeriod,
		yieldTaxIds: yieldTaxIds ?? undefined,
		yieldTaxMode: policy.yieldTaxMode,
		yieldTaxModes: policy.yieldTaxModes,
		yieldTaxRate: policy.yieldTaxRate,
	};
}

/** Builds the minimal proposal: for an existing institution only fields that differ; for a new one everything filled. */
export function buildProposalBody(
	state: InstitutionFormState,
	institution: InstitutionFormSource | undefined,
	profiles: ExistingProfile[],
): InstitutionProposalBody {
	const body: InstitutionProposalBody = {};
	const name = state.name.trim();
	const aliases = parseAliases(state.aliases);
	if (!institution || name !== institution.name) body.name = name;
	if (institution ? !sameSet(aliases, institution.aliases ?? []) : aliases.length) body.aliases = aliases;
	if (
		institution
			? !sameSet(state.countries, institution.operatingCountryCodes ?? [])
			: state.countries.length
	)
		body.operatingCountryCodes = state.countries;
	if (!sameTypes(state.accountTypes, formAccountTypes(institution)))
		body.accountTypes =
			state.accountTypes?.length === INSTITUTION_ACCOUNT_TYPE_OPTIONS.length
				? []
				: (state.accountTypes as InstitutionProposalBody["accountTypes"]);
	if (state.currency !== (institution?.currency ?? "")) body.currency = state.currency || null;
	if (state.closingInclusive !== (institution?.creditStatementClosingInclusive ?? null))
		body.creditStatementClosingInclusive = state.closingInclusive;
	if (state.remainderOnFirst !== (institution?.creditInstallmentRemainderOnFirst ?? null))
		body.creditInstallmentRemainderOnFirst = state.remainderOnFirst;
	if (state.sameRefundPolicy !== (institution?.creditRefundSameStatementPolicy ?? null))
		body.creditRefundSameStatementPolicy = state.sameRefundPolicy;
	if (state.laterRefundPolicy !== (institution?.creditRefundLaterStatementPolicy ?? null))
		body.creditRefundLaterStatementPolicy = state.laterRefundPolicy;
	if (!sameRules(state.rules, institution?.creditCardRules ?? defaultCardRules))
		body.creditCardRules = state.rules;
	const profileEntries: NonNullable<InstitutionProposalBody["profiles"]> = [];
	for (const profile of profiles) {
		const newName = state.profileNames[profile.id] ?? profile.name;
		const rules =
			profile.id in state.profileRules ? state.profileRules[profile.id] : profile.creditCardRules;
		const entry = {
			...(sameRules(rules, profile.creditCardRules) ? {} : { creditCardRules: rules }),
			...(newName === profile.name ? {} : { name: newName }),
		};
		if (Object.keys(entry).length) profileEntries.push({ ...entry, id: profile.id });
	}
	for (const profile of state.newProfiles) {
		const profileName = profile.name.trim();
		if (!profileName) continue;
		profileEntries.push({
			...(profile.rules ? { creditCardRules: profile.rules } : {}),
			name: profileName,
		});
	}
	if (profileEntries.length) body.profiles = profileEntries;
	if (state.policies.length) body.policies = state.policies.map(policyDraftBody);
	if (state.removedPolicies.length) body.removedPolicies = state.removedPolicies;
	return body;
}

/** Existing profiles carrying the names given in this edit. */
export const renamedProfiles = (state: InstitutionFormState, profiles: ExistingProfile[]) =>
	profiles.map(profile => ({ ...profile, name: state.profileNames[profile.id] ?? profile.name }));

/** Reason a profile name cannot be used, given the names of the other profiles. */
export function profileNameProblem(name: string, others: string[]) {
	const trimmed = name.trim();
	if (!trimmed || trimmed.length > 100) return "Informe um nome com até 100 caracteres.";
	return others.some(other => other.trim().toLowerCase() === trimmed.toLowerCase())
		? "Já existe um perfil com esse nome."
		: "";
}

/** Renames a profile in the edit; drafts of a new profile point to it by name and follow the change. */
export function renameProfile(
	state: InstitutionFormState,
	target: { id?: string; key?: string },
	name: string,
): Partial<InstitutionFormState> {
	if (target.id) return { profileNames: { ...state.profileNames, [target.id]: name } };
	const previous = state.newProfiles.find(profile => profile.key === target.key)?.name.trim();
	return {
		newProfiles: state.newProfiles.map(profile =>
			profile.key === target.key ? { ...profile, name } : profile,
		),
		policies: state.policies.map(draft =>
			!draft.profileId && draft.profileName === previous ? { ...draft, profileName: name } : draft,
		),
	};
}

/** Names that would collide: new profile names must be unique among existing and new ones. */
export function duplicateProfileName(state: InstitutionFormState, profiles: ExistingProfile[]) {
	const seen = new Set(profiles.map(profile => profile.name.trim().toLowerCase()));
	for (const profile of state.newProfiles) {
		const name = profile.name.trim().toLowerCase();
		if (!name) continue;
		if (seen.has(name)) return profile.name.trim();
		seen.add(name);
	}
	return undefined;
}

/** Reason a card-rules value cannot be sent, shared by every scope. */
export function invalidCardRules(rules: Rules) {
	const reward = rules?.cashback;
	if (!reward) return false;
	return (
		!(reward.rate > 0) ||
		(reward.internationalRate !== undefined && !(reward.internationalRate > 0)) ||
		(reward.spendAmount === undefined) !== (reward.spendCurrency === undefined) ||
		(reward.spendAmount !== undefined && !(reward.spendAmount > 0)) ||
		(reward.conversionPoints !== null &&
			(!(reward.conversionPoints > 0) ||
				!(reward.conversionAmount! > 0) ||
				!reward.conversionCurrency)) ||
		(reward.yieldPeriod !== null && !((rewardYieldRate(reward) ?? 0) > 0))
	);
}
