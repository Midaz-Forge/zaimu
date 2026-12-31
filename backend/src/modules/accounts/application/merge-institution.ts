import type { InstitutionProfileRules } from "@zaimu/finance/institution-card-rules";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { createEventEnvelope } from "~/shared/application/events";
import { HttpException } from "~/shared/errors";
import { PostgresOutbox } from "~/shared/infra/outbox";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import {
	type InstitutionRuleFields,
	type MergeConflict,
	mergeDefaultProfileRules,
	mergeInstitutionRules,
	type MergeResolutions,
} from "../domain/merge-institution-rules";
import { consolidateYieldPolicyTimeline } from "./consolidate-yield-policy-timeline";
import type { RawQuery } from "./institution-card-rules";
import { normalizeInstitutionAliases } from "./institution-update-payload";

export interface InstitutionMergeInput {
	asAlias?: boolean;
	resolutions?: MergeResolutions;
	targetId: string;
}

interface InstitutionRow extends InstitutionRuleFields {
	aliases: string[] | null;
	id: string;
	logoUrl: string | null;
	name: string;
	normalizedName: string;
	operatingCountryCodes: string[] | null;
	status: string;
	version: number;
}

interface ProfileRow {
	creditCardRules: InstitutionProfileRules | null;
	id: string;
	isDefault: boolean;
	name: string;
}

interface PolicyRuleRow {
	upToBalance: number | string | null;
	yieldFixedRate: number | string | null;
	yieldReferencePercentage: number | string | null;
	yieldReferenceType: string | null;
}

interface PolicyRow {
	accountType: string | null;
	countryCode: string | null;
	currency: string | null;
	effectiveDate: Date | string;
	effectiveUntil: Date | string | null;
	id: string;
	profileId: string | null;
	rules: PolicyRuleRow[];
	status: string;
	yieldPeriod: string | null;
	yieldTaxIds: string[] | null;
	yieldTaxMode: string | null;
	yieldTaxModes: unknown;
	yieldTaxRate: number | string | null;
}

interface PolicySnapshot {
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

type PolicyAction =
	| { action: "KEEP"; policy: PolicyRow }
	| { action: "MOVE"; mappedProfileId: string | null; policy: PolicyRow }
	| { action: "MOVE_RESOLVE"; mappedProfileId: string | null; policy: PolicyRow };

interface MergePlan {
	conflicts: MergeConflict[];
	defaultProfileRules: InstitutionProfileRules | null;
	fields: InstitutionRuleFields;
	policyActions: PolicyAction[];
}

const numberOrNull = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const day = (value: unknown) =>
	value === null || value === undefined
		? null
		: value instanceof Date
			? value.toISOString().slice(0, 10)
			: String(value).slice(0, 10);

async function loadInstitution(query: RawQuery, id: string, lock = false) {
	const [row] = await query<InstitutionRow>(
		`SELECT * FROM "FinancialInstitution" WHERE "id"=$1${lock ? " FOR UPDATE" : ""}`,
		[id],
	);
	return row ?? null;
}

async function loadProfiles(query: RawQuery, institutionId: string) {
	return query<ProfileRow>(
		`SELECT "id","name","isDefault","creditCardRules" FROM "FinancialInstitutionProfile" WHERE "institutionId"=$1 ORDER BY "isDefault" DESC,"name","id"`,
		[institutionId],
	);
}

async function loadPolicies(query: RawQuery, institutionId: string) {
	const policies = await query<Omit<PolicyRow, "rules">>(
		`SELECT "id","profileId","accountType","countryCode","currency","effectiveDate","effectiveUntil","status","yieldPeriod","yieldTaxIds","yieldTaxMode","yieldTaxModes","yieldTaxRate" FROM "FinancialInstitutionYieldPolicy" WHERE "financialInstitutionId"=$1 ORDER BY "effectiveDate","id"`,
		[institutionId],
	);
	if (!policies.length) return [];
	const rules = await query<PolicyRuleRow & { financialYieldPolicyId: string; position: number }>(
		`SELECT "financialYieldPolicyId","position","upToBalance","yieldFixedRate","yieldReferencePercentage","yieldReferenceType" FROM "FinancialInstitutionYieldRule" WHERE "financialYieldPolicyId"=ANY($1::text[]) ORDER BY "financialYieldPolicyId","position"`,
		[policies.map(policy => policy.id)],
	);
	return policies.map(policy => ({
		...policy,
		rules: rules
			.filter(rule => rule.financialYieldPolicyId === policy.id)
			.map(({ financialYieldPolicyId: _id, position: _position, ...rule }) => rule),
	}));
}

function policySnapshot(policy: PolicyRow, profileName: string | null): PolicySnapshot {
	return {
		accountType: policy.accountType,
		countryCode: policy.countryCode,
		currency: policy.currency,
		effectiveDate: day(policy.effectiveDate)!,
		effectiveUntil: day(policy.effectiveUntil),
		profileName,
		rules: policy.rules.map(rule => ({
			upToBalance: numberOrNull(rule.upToBalance),
			yieldFixedRate: numberOrNull(rule.yieldFixedRate),
			yieldReferencePercentage: numberOrNull(rule.yieldReferencePercentage),
			yieldReferenceType: rule.yieldReferenceType,
		})),
		yieldPeriod: policy.yieldPeriod,
		yieldTaxIds: policy.yieldTaxIds ?? [],
		yieldTaxMode: policy.yieldTaxMode,
		yieldTaxModes: policy.yieldTaxModes,
		yieldTaxRate: numberOrNull(policy.yieldTaxRate),
	};
}

const policyEnd = (policy: PolicyRow) => day(policy.effectiveUntil);

function policiesOverlap(left: PolicyRow, right: PolicyRow) {
	const leftStart = day(left.effectiveDate)!;
	const rightStart = day(right.effectiveDate)!;
	const leftEnd = policyEnd(left);
	const rightEnd = policyEnd(right);
	return (leftEnd === null || rightStart < leftEnd) && (rightEnd === null || leftStart < rightEnd);
}

const samePolicyScope = (
	left: { accountType: string | null; countryCode: string | null; currency: string | null },
	right: { accountType: string | null; countryCode: string | null; currency: string | null },
) =>
	left.accountType === right.accountType &&
	left.countryCode === right.countryCode &&
	left.currency === right.currency;

function buildMergePlan({
	resolutions,
	source,
	sourcePolicies,
	sourceProfiles,
	target,
	targetPolicies,
	targetProfiles,
}: {
	resolutions: MergeResolutions;
	source: InstitutionRow;
	sourcePolicies: PolicyRow[];
	sourceProfiles: ProfileRow[];
	target: InstitutionRow;
	targetPolicies: PolicyRow[];
	targetProfiles: ProfileRow[];
}): MergePlan {
	const sourceDefault = sourceProfiles.find(profile => profile.isDefault);
	const targetDefault = targetProfiles.find(profile => profile.isDefault);
	const rules = mergeInstitutionRules(source, target, resolutions);
	const defaultProfile = mergeDefaultProfileRules(
		sourceDefault?.creditCardRules ?? null,
		targetDefault?.creditCardRules ?? null,
		resolutions,
	);
	const mapProfile = (profileId: string | null) => {
		if (profileId === null) return null;
		return profileId === sourceDefault?.id ? (targetDefault?.id ?? null) : profileId;
	};
	const profileName = (profiles: ProfileRow[], profileId: string | null) =>
		profiles.find(profile => profile.id === profileId)?.name ?? null;
	const policyConflicts: MergeConflict[] = [];
	const policyActions: PolicyAction[] = [];
	for (const policy of sourcePolicies) {
		const mappedProfileId = mapProfile(policy.profileId);
		const overlapping = targetPolicies.filter(
			candidate =>
				samePolicyScope(candidate, policy) &&
				candidate.profileId === mappedProfileId &&
				policiesOverlap(candidate, policy),
		);
		if (!overlapping.length) {
			policyActions.push({ action: "MOVE", mappedProfileId, policy });
			continue;
		}
		const key = `policy:${policy.id}`;
		policyConflicts.push({
			key,
			kind: "POLICY",
			source: policySnapshot(policy, profileName(sourceProfiles, policy.profileId)),
			target: overlapping.map(candidate =>
				policySnapshot(candidate, profileName(targetProfiles, candidate.profileId)),
			),
		});
		policyActions.push(
			resolutions[key] === "SOURCE"
				? { action: "MOVE_RESOLVE", mappedProfileId, policy }
				: { action: "KEEP", policy },
		);
	}
	const conflicts = [...rules.conflicts, ...defaultProfile.conflicts, ...policyConflicts];
	return {
		conflicts,
		defaultProfileRules: defaultProfile.rules,
		fields: rules.fields,
		policyActions,
	};
}

async function assertApprovedPair(query: RawQuery, sourceId: string, targetId: string, lock: boolean) {
	if (sourceId === targetId) throw new HttpException("Informe outra instituição de destino", 400);
	if (lock)
		await query(
			`SELECT "id" FROM "FinancialInstitution" WHERE "id"=ANY($1::text[]) ORDER BY "id" FOR UPDATE`,
			[[sourceId, targetId]],
		);
	const source = await loadInstitution(query, sourceId);
	if (source?.status !== "APPROVED") throw new HttpException("Instituição aprovada não encontrada", 404);
	const target = await loadInstitution(query, targetId);
	if (target?.status !== "APPROVED")
		throw new HttpException("Instituição aprovada de destino não encontrada", 404);
	return { source, target };
}

export async function previewInstitutionMerge(sourceId: string, targetId: string) {
	const { source, target } = await assertApprovedPair(queryRaw, sourceId, targetId, false);
	const [sourceProfiles, targetProfiles, sourcePolicies, targetPolicies] = await Promise.all([
		loadProfiles(queryRaw, sourceId),
		loadProfiles(queryRaw, targetId),
		loadPolicies(queryRaw, sourceId),
		loadPolicies(queryRaw, targetId),
	]);
	const plan = buildMergePlan({
		resolutions: {},
		source,
		sourcePolicies,
		sourceProfiles,
		target,
		targetPolicies,
		targetProfiles,
	});
	return { conflicts: plan.conflicts };
}

async function moveProfiles(
	query: RawQuery,
	source: InstitutionRow,
	sourceProfiles: ProfileRow[],
	targetProfiles: ProfileRow[],
	targetId: string,
) {
	const names = new Set(targetProfiles.map(profile => profile.name.trim().toLowerCase()));
	const renamed = new Map<string, string>();
	for (const profile of sourceProfiles.filter(profile => !profile.isDefault)) {
		let name = profile.name.trim();
		if (names.has(name.toLowerCase())) {
			const base = profile.name.trim();
			let suffix = " (mesclada)";
			let candidate = `${base.slice(0, Math.max(1, 100 - suffix.length))}${suffix}`;
			for (let index = 2; names.has(candidate.toLowerCase()); index++) {
				suffix = ` (mesclada ${index})`;
				candidate = `${base.slice(0, Math.max(1, 100 - suffix.length))}${suffix}`;
			}
			name = candidate;
			renamed.set(profile.id, name);
		}
		names.add(name.toLowerCase());
		await query(
			`UPDATE "FinancialInstitutionProfile" SET "institutionId"=$2,"name"=$3,"updatedAt"=NOW() WHERE "id"=$1`,
			[profile.id, targetId, name],
		);
	}
	return renamed;
}

async function moveYieldProfiles(query: RawQuery, sourceId: string, targetId: string) {
	const sourceProfiles = await query<{ id: string; name: string }>(
		`SELECT "id","name" FROM "YieldProfile" WHERE "institutionId"=$1 ORDER BY "id" FOR UPDATE`,
		[sourceId],
	);
	if (!sourceProfiles.length) return;
	const names = new Set(
		(
			await query<{ name: string }>(
				`SELECT trim("name") AS "name" FROM "YieldProfile" WHERE "institutionId"=$1`,
				[targetId],
			)
		).map(row => row.name.toLowerCase()),
	);
	for (const profile of sourceProfiles) {
		let name = profile.name.trim();
		if (names.has(name.toLowerCase())) {
			const base = profile.name.trim();
			let suffix = " (mesclada)";
			let candidate = `${base.slice(0, Math.max(1, 100 - suffix.length))}${suffix}`;
			for (let index = 2; names.has(candidate.toLowerCase()); index++) {
				suffix = ` (mesclada ${index})`;
				candidate = `${base.slice(0, Math.max(1, 100 - suffix.length))}${suffix}`;
			}
			name = candidate;
		}
		names.add(name.toLowerCase());
		await query(
			`UPDATE "YieldProfile" SET "institutionId"=$2,"name"=$3,"updatedAt"=NOW() WHERE "id"=$1`,
			[profile.id, targetId, name],
		);
	}
}

async function mergeInstitutionLinks(
	query: RawQuery,
	sourceDefaultId: string | null,
	sourceId: string,
	targetDefaultId: string,
	targetId: string,
) {
	const sourceLinks = await query<{
		globalRulesFrom: Date | string | null;
		id: string;
		userId: string;
	}>(
		`SELECT "id","userId","globalRulesFrom" FROM "UserFinancialInstitution" WHERE "institutionId"=$1 ORDER BY "id" FOR UPDATE`,
		[sourceId],
	);
	if (!sourceLinks.length) return;
	const targetLinks = await query<{
		globalRulesFrom: Date | string | null;
		id: string;
		userId: string;
	}>(
		`SELECT "id","userId","globalRulesFrom" FROM "UserFinancialInstitution" WHERE "institutionId"=$1 ORDER BY "id" FOR UPDATE`,
		[targetId],
	);
	const targetByUser = new Map(targetLinks.map(link => [link.userId, link]));
	const targetChangeDates = new Map<string, Set<string>>();
	const targetChanges = targetLinks.length
		? await query<{ effectiveDate: Date | string; id: string; linkId: string }>(
				`SELECT "id","linkId","effectiveDate" FROM "UserInstitutionProfileChange" WHERE "linkId"=ANY($1::text[])`,
				[targetLinks.map(link => link.id)],
			)
		: [];
	for (const change of targetChanges) {
		const dates = targetChangeDates.get(change.linkId) ?? new Set<string>();
		dates.add(day(change.effectiveDate)!);
		targetChangeDates.set(change.linkId, dates);
	}
	const minDate = (left: unknown, right: unknown) => {
		const a = day(left);
		const b = day(right);
		if (!a) return b;
		if (!b) return a;
		return [a, b].toSorted()[0]!;
	};
	for (const link of sourceLinks) {
		const sourceChanges = await query<{
			effectiveDate: Date | string;
			id: string;
			profileId: string;
		}>(
			`SELECT "id","profileId","effectiveDate" FROM "UserInstitutionProfileChange" WHERE "linkId"=$1 ORDER BY "effectiveDate","id"`,
			[link.id],
		);
		const mappedProfile = (profileId: string) =>
			sourceDefaultId && profileId === sourceDefaultId ? targetDefaultId : profileId;
		const existing = targetByUser.get(link.userId);
		if (!existing) {
			await query(
				`UPDATE "UserFinancialInstitution" SET "institutionId"=$2,"updatedAt"=NOW() WHERE "id"=$1`,
				[link.id, targetId],
			);
			for (const change of sourceChanges) {
				const profileId = mappedProfile(change.profileId);
				if (profileId !== change.profileId)
					await query(
						`UPDATE "UserInstitutionProfileChange" SET "profileId"=$2,"updatedAt"=NOW() WHERE "id"=$1`,
						[change.id, profileId],
					);
			}
			targetByUser.set(link.userId, link);
			continue;
		}
		const dates = targetChangeDates.get(existing.id) ?? new Set<string>();
		for (const change of sourceChanges) {
			const date = day(change.effectiveDate)!;
			if (dates.has(date)) {
				await query(`DELETE FROM "UserInstitutionProfileChange" WHERE "id"=$1`, [change.id]);
				continue;
			}
			await query(
				`UPDATE "UserInstitutionProfileChange" SET "linkId"=$2,"profileId"=$3,"updatedAt"=NOW() WHERE "id"=$1`,
				[change.id, existing.id, mappedProfile(change.profileId)],
			);
			dates.add(date);
		}
		targetChangeDates.set(existing.id, dates);
		const globalRulesFrom = minDate(existing.globalRulesFrom, link.globalRulesFrom);
		if (day(existing.globalRulesFrom) !== globalRulesFrom)
			await query(
				`UPDATE "UserFinancialInstitution" SET "globalRulesFrom"=$2,"updatedAt"=NOW() WHERE "id"=$1`,
				[existing.id, globalRulesFrom],
			);
		existing.globalRulesFrom = globalRulesFrom;
		await query(`DELETE FROM "UserFinancialInstitution" WHERE "id"=$1`, [link.id]);
	}
}

async function moveAccounts(query: RawQuery, source: InstitutionRow, targetId: string) {
	const sourceAccounts = await query<{
		id: string;
		name: string | null;
		type: string;
		userId: string;
	}>(`SELECT "id","userId","name","type" FROM "FinancialAccount" WHERE "institutionId"=$1 ORDER BY "id"`, [
		source.id,
	]);
	const targetAccounts = await query<{
		name: string | null;
		type: string;
		userId: string;
	}>(`SELECT "userId","name","type" FROM "FinancialAccount" WHERE "institutionId"=$1`, [targetId]);
	const key = (account: { name: string | null; type: string; userId: string }) =>
		account.name === null ? null : `${account.userId}\0${account.type}\0${account.name}`;
	const taken = new Set(
		targetAccounts
			.map(key)
			.filter((value): value is string => value !== null)
			.concat(sourceAccounts.map(key).filter((value): value is string => value !== null)),
	);
	const targetKeys = new Set(targetAccounts.map(key).filter((value): value is string => value !== null));
	for (const account of sourceAccounts) {
		if (account.name === null) continue;
		const ownKey = key(account)!;
		if (!targetKeys.has(ownKey)) continue;
		// The account survives the merge; only its name leaves room for the target's own account.
		const base = account.name.slice(0, 70);
		let suffix = ` (${source.name})`;
		let candidate = `${base.slice(0, Math.max(1, 70 - suffix.length))}${suffix}`;
		for (let index = 2; taken.has(`${account.userId}\0${account.type}\0${candidate}`); index++) {
			suffix = ` (${source.name} ${index})`;
			candidate = `${base.slice(0, Math.max(1, 70 - suffix.length))}${suffix}`;
		}
		taken.add(`${account.userId}\0${account.type}\0${candidate}`);
		await query(`UPDATE "FinancialAccount" SET "name"=$2,"updatedAt"=NOW() WHERE "id"=$1`, [
			account.id,
			candidate,
		]);
	}
	await query(
		`UPDATE "FinancialAccount" SET "institutionId"=$2,"updatedAt"=NOW() WHERE "institutionId"=$1`,
		[source.id, targetId],
	);
	return sourceAccounts.length;
}

export async function mergeInstitutionCatalog(
	reviewerId: string,
	sourceId: string,
	input: InstitutionMergeInput,
) {
	return withRawTransaction(async query => {
		const { source, target } = await assertApprovedPair(query, sourceId, input.targetId, true);
		const targetId = target.id;
		const sourceProfiles = await loadProfiles(query, source.id);
		const targetProfiles = await loadProfiles(query, targetId);
		let targetDefault = targetProfiles.find(profile => profile.isDefault);
		if (!targetDefault) {
			targetDefault = {
				creditCardRules: null,
				id: crypto.randomUUID(),
				isDefault: true,
				name: "Padrão",
			};
			targetProfiles.push(targetDefault);
			await query(
				`INSERT INTO "FinancialInstitutionProfile" ("id","institutionId","name","isDefault","updatedAt") VALUES ($1,$2,'Padrão',true,NOW())`,
				[targetDefault.id, targetId],
			);
		}
		const sourceDefault = sourceProfiles.find(profile => profile.isDefault) ?? null;
		const [sourcePolicies, targetPolicies] = await Promise.all([
			loadPolicies(query, source.id),
			loadPolicies(query, targetId),
		]);
		const resolutions = input.resolutions ?? {};
		const plan = buildMergePlan({
			resolutions,
			source,
			sourcePolicies,
			sourceProfiles,
			target,
			targetPolicies,
			targetProfiles,
		});
		const missing = plan.conflicts.filter(conflict => !resolutions[conflict.key]);
		if (missing.length) throw new HttpException("Resolva as regras diferentes antes de mesclar", 409);
		const asAlias = input.asAlias !== false;
		const aliases = normalizeInstitutionAliases(
			asAlias
				? [...(target.aliases ?? []), source.name, ...(source.aliases ?? [])]
				: (target.aliases ?? []),
			target.normalizedName,
		);
		const operatingCountryCodes =
			source.operatingCountryCodes === null && target.operatingCountryCodes === null
				? null
				: [
						...new Set([
							...(target.operatingCountryCodes ?? []),
							...(source.operatingCountryCodes ?? []),
						]),
					];
		await query(
			`UPDATE "FinancialInstitution" SET "accountTypes"=$2,"creditCardRules"=$3::json,"creditInstallmentRemainderOnFirst"=$4,"creditRefundLaterStatementPolicy"=$5,"creditRefundSameStatementPolicy"=$6,"creditStatementClosingInclusive"=$7,"currency"=$8,"operatingCountryCodes"=$9,"aliases"=$10::varchar[],"logoUrl"=COALESCE("logoUrl",$11),"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1`,
			[
				targetId,
				plan.fields.accountTypes,
				JSON.stringify(plan.fields.creditCardRules),
				plan.fields.creditInstallmentRemainderOnFirst,
				plan.fields.creditRefundLaterStatementPolicy,
				plan.fields.creditRefundSameStatementPolicy,
				plan.fields.creditStatementClosingInclusive,
				plan.fields.currency,
				operatingCountryCodes,
				aliases,
				source.logoUrl,
			],
		);
		await query(
			`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$2::json,"updatedAt"=NOW() WHERE "id"=$1`,
			[
				targetDefault.id,
				plan.defaultProfileRules === null ? null : JSON.stringify(plan.defaultProfileRules),
			],
		);
		await moveProfiles(query, source, sourceProfiles, targetProfiles, targetId);
		const movedPolicyDates: string[] = [];
		for (const entry of plan.policyActions) {
			if (entry.action === "KEEP") continue;
			const mappedProfileId = entry.mappedProfileId;
			await query(
				`UPDATE "FinancialInstitutionYieldPolicy" SET "financialInstitutionId"=$2,"profileId"=$3,"updatedAt"=NOW() WHERE "id"=$1`,
				[entry.policy.id, targetId, mappedProfileId],
			);
			movedPolicyDates.push(day(entry.policy.effectiveDate)!);
			if (entry.action === "MOVE_RESOLVE")
				await consolidateYieldPolicyTimeline(query, {
					accountType: entry.policy.accountType,
					countryCode: entry.policy.countryCode,
					currency: entry.policy.currency,
					financialInstitutionId: targetId,
					focusId: entry.policy.id,
					profileId: mappedProfileId,
				});
		}
		if (sourceDefault)
			await query(
				`UPDATE "FinancialAccountProfileChange" SET "institutionProfileId"=$2,"updatedAt"=NOW() WHERE "institutionProfileId"=$1`,
				[sourceDefault.id, targetDefault.id],
			);
		await mergeInstitutionLinks(query, sourceDefault?.id ?? null, source.id, targetDefault.id, targetId);
		const accounts = await moveAccounts(query, source, targetId);
		await query(`UPDATE "Loan" SET "institutionId"=$2,"updatedAt"=NOW() WHERE "institutionId"=$1`, [
			source.id,
			targetId,
		]);
		await moveYieldProfiles(query, source.id, targetId);
		await query(
			`UPDATE "FinancialInstitutionProviderLink" SET "institutionId"=$2,"updatedAt"=NOW() WHERE "institutionId"=$1`,
			[source.id, targetId],
		);
		await query(
			`UPDATE "FinancialInstitutionProposal" SET "status"='SUPERSEDED',"reason"='Instituição mesclada a registro aprovado',"updatedAt"=NOW() WHERE "institutionId"=$1 AND "status"='PENDING'`,
			[source.id],
		);
		await query(
			`UPDATE "FinancialInstitution" SET "status"='MERGED',"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1`,
			[source.id],
		);
		const proposalId = crypto.randomUUID();
		const payload = {
			asAlias,
			conflicts: plan.conflicts,
			resolutions,
			targetId,
		};
		await query(
			`INSERT INTO "FinancialInstitutionProposal" ("id","institutionId","authorId","kind","baseVersion","payload","status","reviewerId","reviewedAt","updatedAt") VALUES ($1,$2,$3,'MERGE',$4,$5::json,'APPROVED',$3,NOW(),NOW()) RETURNING *`,
			[proposalId, source.id, reviewerId, source.version, JSON.stringify(payload)],
		);
		const [afterSource] = await query(`SELECT * FROM "FinancialInstitution" WHERE "id"=$1`, [source.id]);
		const [afterTarget] = await query(`SELECT * FROM "FinancialInstitution" WHERE "id"=$1`, [targetId]);
		await query(
			`INSERT INTO "InstitutionReviewAudit" ("id","proposalId","reviewerId","action","payload") VALUES ($1,$2,$3,'APPROVE',$4::json)`,
			[
				crypto.randomUUID(),
				proposalId,
				reviewerId,
				JSON.stringify({
					after: { source: afterSource, target: afterTarget },
					before: {
						policies: sourcePolicies,
						profiles: sourceProfiles,
						source,
						target,
					},
					conflicts: plan.conflicts,
					proposal: payload,
					resolutions,
					targetId,
				}),
			],
		);
		const affected = await query<{ userId: string }>(
			`SELECT DISTINCT "userId" FROM (
				SELECT "userId" FROM "FinancialAccount" WHERE "institutionId"=$1
				UNION SELECT "userId" FROM "UserFinancialInstitution" WHERE "institutionId"=$1
				UNION SELECT "userId" FROM "Loan" WHERE "institutionId"=$1
			) affected`,
			[targetId],
		);
		await new PostgresOutbox().append(
			createEventEnvelope({
				aggregateId: targetId,
				aggregateType: "account",
				correlationId: proposalId,
				eventType: "account.institution.reviewed",
				payload: { proposalId, sourceId: source.id, status: "APPROVED", targetId },
				userIds: affected.map(row => row.userId),
			}),
		);
		if (movedPolicyDates.length) {
			const from = movedPolicyDates.toSorted()[0]!;
			const affectedAccounts = await query<{ id: string }>(
				`SELECT "id" FROM "FinancialAccount" WHERE "institutionId"=$1`,
				[targetId],
			);
			for (const account of affectedAccounts)
				await enqueueAccountYieldRecalculation(
					account.id,
					new Date(`${from}T00:00:00`),
					`institution-merge:${proposalId}`,
				);
		}
		return {
			accounts,
			institutionId: targetId,
			sourceId: source.id,
			status: "APPROVED",
		};
	});
}
