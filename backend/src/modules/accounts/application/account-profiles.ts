import { businessNow } from "@zaimu/finance/time-zone";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { assertTaxSelection } from "~/modules/taxes/catalog";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { assertFinancialAccountYieldSettings } from "../domain/assert-financial-account-yield-settings";
import {
	firstProfileDifference,
	orderedProfilePeriods,
	PROFILE_FROM_BEGINNING_DATE,
	type ProfilePeriod,
	profilePeriodChanges,
} from "../domain/profile-periods";
import type {
	AccountProfilesReturn,
	YieldProfileInput,
	YieldProfileProposalBody,
	YieldProfileProposalReturn,
	YieldProfileReturn,
	YieldProfileReviewProposalReturn,
} from "../infra/dto/account-profile";
import { visibleInstitution } from "./universal-institutions";

/** Stands for the account's own rule or its institution's; stored as a change without any profile. */
export const DEFAULT_ACCOUNT_PROFILE = "default";
const MAX_PENDING_PROPOSALS_PER_USER = 20;

type ProfileOption = (typeof AccountProfilesReturn.static)["profiles"][number];

const yieldProfileColumns = `"id","institutionId","name","version","yieldReferenceType","yieldReferencePercentage"::float8 AS "yieldReferencePercentage","yieldFixedRate"::float8 AS "yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate"::float8 AS "yieldTaxRate"`;

/** Profiles an account may use: the default, its institution's and the global yield profiles for it. */
async function accountProfileOptions(institutionId: null | string) {
	const rows = await queryRaw<ProfileOption>(
		`SELECT "id",false AS "isDefault",'INSTITUTION' AS "kind","name" FROM "FinancialInstitutionProfile" WHERE "institutionId"=$1 AND NOT "isDefault"
		 UNION ALL SELECT "id",false,'YIELD',"name" FROM "YieldProfile" WHERE "institutionId" IS NULL OR "institutionId"=$1
		 ORDER BY "kind","name"`,
		[institutionId],
	);
	return [
		{ id: DEFAULT_ACCOUNT_PROFILE, isDefault: true, kind: "DEFAULT" as const, name: "Padrão" },
		...rows,
	];
}

async function profileAccount(accountId: string) {
	const [account] = await queryRaw<{ institutionId: null | string; type: string }>(
		`SELECT "institutionId","type" FROM "FinancialAccount" WHERE "id"=$1`,
		[accountId],
	);
	if (!account) throw new HttpException("Conta não encontrada", 404);
	if (account.type === "CREDIT_CARD" || account.type === "CRYPTO")
		throw new HttpException("Este tipo de conta não possui rendimento", 400);
	return account;
}

const storedChanges = (accountId: string) =>
	queryRaw<{ date: string; profileId: string }>(
		`SELECT "effectiveDate"::text AS "date",COALESCE("yieldProfileId","institutionProfileId",$2) AS "profileId" FROM "FinancialAccountProfileChange" WHERE "financialAccountId"=$1 ORDER BY "effectiveDate"`,
		[accountId, DEFAULT_ACCOUNT_PROFILE],
	);

export async function getAccountProfiles(accountId: string) {
	const account = await profileAccount(accountId);
	const [profiles, changes] = await Promise.all([
		accountProfileOptions(account.institutionId),
		storedChanges(accountId),
	]);
	return {
		history: changes.map(change => ({
			effectiveDate: change.date === PROFILE_FROM_BEGINNING_DATE ? null : change.date,
			profileId: change.profileId,
		})),
		profiles,
	};
}

/** Replays from `date`; a frozen historical rule stops covering the days from then on. */
async function replayAccountFrom(accountId: string, date: string) {
	await queryRaw(
		`UPDATE "FinancialAccount" SET "historicalYieldSettings" = CASE WHEN $2::text = $3 THEN NULL ELSE jsonb_set("historicalYieldSettings"::jsonb, '{throughDate}', to_jsonb(($2::date - 1)::text)) END WHERE "id" = $1 AND "historicalYieldSettings" IS NOT NULL AND ($2::text = $3 OR "historicalYieldSettings"->>'throughDate' >= $2::text)`,
		[accountId, date, PROFILE_FROM_BEGINNING_DATE],
	);
	await enqueueAccountYieldRecalculation(
		accountId,
		new Date(`${date}T00:00:00`),
		`account-profile:${crypto.randomUUID()}`,
	);
}

/** Replaces the account's whole profile timeline. Runs inside the caller's transaction. */
export async function saveAccountProfilePeriods(accountId: string, input: ProfilePeriod[]) {
	const periods = orderedProfilePeriods(input);
	const account = await profileAccount(accountId);
	const options = new Map(
		(await accountProfileOptions(account.institutionId)).map(option => [option.id, option]),
	);
	if (periods.some(period => !options.has(period.profileId)))
		throw new HttpException("Perfil de conta não encontrado", 404);
	const changes = profilePeriodChanges(periods, DEFAULT_ACCOUNT_PROFILE);
	await queryRaw(`SELECT "id" FROM "FinancialAccount" WHERE "id"=$1 FOR UPDATE`, [accountId]);
	const earliest = firstProfileDifference(await storedChanges(accountId), changes);
	if (!earliest) return;
	const idOf = (profileId: string, kind: ProfileOption["kind"]) =>
		options.get(profileId)?.kind === kind ? profileId : null;
	await queryRaw(`DELETE FROM "FinancialAccountProfileChange" WHERE "financialAccountId"=$1`, [accountId]);
	await queryRaw(
		`INSERT INTO "FinancialAccountProfileChange" ("id","financialAccountId","effectiveDate","institutionProfileId","yieldProfileId")
		 SELECT row."id",$1,row."date"::date,row."institutionProfileId",row."yieldProfileId"
		 FROM jsonb_to_recordset($2::jsonb) AS row("id" text,"date" text,"institutionProfileId" text,"yieldProfileId" text)`,
		[
			accountId,
			JSON.stringify(
				changes.map(change => ({
					date: change.date,
					id: crypto.randomUUID(),
					institutionProfileId: idOf(change.profileId, "INSTITUTION"),
					yieldProfileId: idOf(change.profileId, "YIELD"),
				})),
			),
		],
	);
	await replayAccountFrom(accountId, earliest);
}

/** After an account changes institution, periods that used a profile of another one return to the default. */
export async function detachForeignInstitutionProfiles(accountId: string, institutionId: null | string) {
	const detached = await queryRaw<{ date: string }>(
		`UPDATE "FinancialAccountProfileChange" change SET "institutionProfileId"=NULL,"yieldProfileId"=NULL,"updatedAt"=NOW()
		 WHERE change."financialAccountId"=$1 AND (
		  EXISTS (SELECT 1 FROM "FinancialInstitutionProfile" profile WHERE profile."id"=change."institutionProfileId" AND profile."institutionId" IS DISTINCT FROM $2)
		  OR EXISTS (SELECT 1 FROM "YieldProfile" profile WHERE profile."id"=change."yieldProfileId" AND profile."institutionId" IS NOT NULL AND profile."institutionId" IS DISTINCT FROM $2))
		 RETURNING change."effectiveDate"::text AS "date"`,
		[accountId, institutionId],
	);
	const earliest = detached.map(change => change.date).toSorted()[0];
	if (earliest) await replayAccountFrom(accountId, earliest);
}

/** Global profiles visible to the viewer: generic ones and those of approved or own institutions; admins see all. */
export const listYieldProfiles = (viewerId: string) =>
	queryRaw<YieldProfileReturn>(
		`SELECT ${yieldProfileColumns} FROM "YieldProfile"
		 WHERE "institutionId" IS NULL
		  OR "institutionId" IN (SELECT "id" FROM "FinancialInstitution" WHERE "status"='APPROVED' OR "userId"=$1)
		  OR EXISTS (SELECT 1 FROM "user" WHERE "id"=$1 AND "role" IN ('ADMIN','OWNER'))
		 ORDER BY "name"`,
		[viewerId],
	);

interface ProfileValues {
	institutionId: null | string;
	name: string;
	yieldFixedRate: null | number;
	yieldPeriod: null | "MONTHLY" | "YEARLY";
	yieldReferencePercentage: null | number;
	yieldReferenceType: null | "CDI" | "IPCA" | "SELIC" | "TR";
	yieldTaxIds: string[];
	yieldTaxModes: null | Record<string, "DAILY" | "ON_REDEMPTION">;
	yieldTaxRate: null | number;
}

const profileParams = (values: ProfileValues) => [
	values.institutionId,
	values.name,
	values.yieldReferenceType,
	values.yieldReferencePercentage,
	values.yieldFixedRate,
	values.yieldPeriod,
	values.yieldTaxIds,
	values.yieldTaxModes ? JSON.stringify(values.yieldTaxModes) : null,
	values.yieldTaxRate,
];

/** Validates a profile of the global catalog and returns its stored values. */
async function profileValues(
	input: YieldProfileInput,
	existing: { id: string; yieldTaxIds: string[] } | null,
	allowedInstitution: (id: string) => Promise<unknown>,
): Promise<ProfileValues> {
	assertFinancialAccountYieldSettings({ ...input, type: "CHECKING" });
	if (input.yieldFixedRate == null && !input.yieldReferenceType)
		throw new HttpException("Informe a taxa de referência, a taxa fixa ou ambas", 400);
	const institutionId = input.institutionId ?? null;
	if (institutionId) await allowedInstitution(institutionId);
	const name = input.name.trim();
	const duplicates = await queryRaw(
		`SELECT "id" FROM "YieldProfile" WHERE lower(trim("name"))=lower($1) AND "institutionId" IS NOT DISTINCT FROM $2 AND "id" IS DISTINCT FROM $3`,
		[name, institutionId, existing?.id ?? ""],
	);
	if (duplicates.length) throw new HttpException("Já existe um perfil com este nome", 409);
	await assertTaxSelection(input.yieldTaxIds, existing?.yieldTaxIds ?? [], businessNow());
	return {
		institutionId,
		name,
		yieldFixedRate: input.yieldFixedRate ?? null,
		yieldPeriod: input.yieldPeriod ?? null,
		yieldReferencePercentage: input.yieldReferencePercentage ?? null,
		yieldReferenceType: input.yieldReferenceType ?? null,
		yieldTaxIds: input.yieldTaxIds ?? [],
		yieldTaxModes: input.yieldTaxModes ?? null,
		yieldTaxRate: input.yieldTaxRate ?? null,
	};
}

const assertInstitutionExists = async (id: string) => {
	const [institution] = await queryRaw(`SELECT "id" FROM "FinancialInstitution" WHERE "id"=$1`, [id]);
	if (!institution) throw new HttpException("Instituição financeira não encontrada", 400);
};

const insertYieldProfile = async (values: ProfileValues) => {
	const [profile] = await queryRaw<YieldProfileReturn>(
		`INSERT INTO "YieldProfile" ("id","institutionId","name","version","yieldReferenceType","yieldReferencePercentage","yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate")
		 VALUES ($1,$2,$3,1,$4::"ReferenceRateType",$5,$6,$7::"FinancialAccountYieldPeriod",$8::varchar[],$9::json,$10) RETURNING ${yieldProfileColumns}`,
		[crypto.randomUUID(), ...profileParams(values)],
	);
	return profile!;
};

const updateYieldProfileRow = async (id: string, values: ProfileValues) => {
	const [profile] = await queryRaw<YieldProfileReturn>(
		`UPDATE "YieldProfile" SET "institutionId"=$2,"name"=$3,"yieldReferenceType"=$4::"ReferenceRateType","yieldReferencePercentage"=$5,"yieldFixedRate"=$6,"yieldPeriod"=$7::"FinancialAccountYieldPeriod","yieldTaxIds"=$8::varchar[],"yieldTaxModes"=$9::json,"yieldTaxRate"=$10,"version"="version"+1,"updatedAt"=NOW()
		 WHERE "id"=$1 RETURNING ${yieldProfileColumns}`,
		[id, ...profileParams(values)],
	);
	return profile!;
};

/** First day each account uses a profile: every later day may depend on it. */
const profileUsage = (id: string) =>
	queryRaw<{ accountId: string; date: string; institutionId: null | string }>(
		`SELECT change."financialAccountId" AS "accountId",MIN(change."effectiveDate")::text AS "date",account."institutionId"
		 FROM "FinancialAccountProfileChange" change JOIN "FinancialAccount" account ON account."id"=change."financialAccountId"
		 WHERE change."yieldProfileId"=$1 GROUP BY change."financialAccountId",account."institutionId"`,
		[id],
	);

/** Rejects restricting to an institution when an account of another one already uses the profile. */
function assertUsageWithinInstitution(
	usage: { institutionId: null | string }[],
	institutionId: null | string,
) {
	if (institutionId && usage.some(account => account.institutionId !== institutionId))
		throw new HttpException("Este perfil é usado por uma conta de outra instituição", 409);
}

export async function createYieldProfile(adminId: string, input: YieldProfileInput) {
	const values = await profileValues(input, null, id => visibleInstitution(adminId, id));
	return insertYieldProfile(values);
}

export async function updateYieldProfile(id: string, input: YieldProfileInput) {
	const { profile, usage } = await withRawTransaction(async () => {
		const [existing] = await queryRaw<{ id: string; yieldTaxIds: string[] }>(
			`SELECT "id","yieldTaxIds" FROM "YieldProfile" WHERE "id"=$1 FOR UPDATE`,
			[id],
		);
		if (!existing) throw new HttpException("Perfil de conta não encontrado", 404);
		const values = await profileValues(input, existing, assertInstitutionExists);
		const used = await profileUsage(id);
		assertUsageWithinInstitution(used, values.institutionId);
		return { profile: await updateYieldProfileRow(id, values), usage: used };
	});
	for (const account of usage) await replayAccountFrom(account.accountId, account.date);
	return profile;
}

/** The foreign key clears the periods that used it, which then follow the default rule. */
export async function deleteYieldProfile(id: string) {
	const usage = await withRawTransaction(async () => {
		const [profile] = await queryRaw(`SELECT "id" FROM "YieldProfile" WHERE "id"=$1 FOR UPDATE`, [id]);
		if (!profile) throw new HttpException("Perfil de conta não encontrado", 404);
		const used = await profileUsage(id);
		await queryRaw(`DELETE FROM "YieldProfile" WHERE "id"=$1`, [id]);
		return used;
	});
	for (const account of usage) await replayAccountFrom(account.accountId, account.date);
}

/** A profile of the catalog the user may see, with its current version. */
async function visibleYieldProfile(userId: string, id: string) {
	const [profile] = await queryRaw<{
		id: string;
		institutionId: null | string;
		version: number;
		yieldTaxIds: string[];
	}>(
		`SELECT p."id",p."institutionId",p."version",p."yieldTaxIds" FROM "YieldProfile" p
		 WHERE p."id"=$1 AND (p."institutionId" IS NULL OR EXISTS (SELECT 1 FROM "FinancialInstitution" i WHERE i."id"=p."institutionId" AND (i."status"='APPROVED' OR i."userId"=$2)))
		 FOR UPDATE`,
		[id, userId],
	);
	if (!profile) throw new HttpException("Perfil de conta não encontrado", 404);
	return profile;
}

/** Suggests adding a profile to the catalog or changing one; nothing changes until an admin approves. */
export async function suggestYieldProfile(authorId: string, body: YieldProfileProposalBody) {
	const { kind, yieldProfileId, ...input } = body;
	if (kind === "CREATE" && yieldProfileId)
		throw new HttpException("Sugestão de criação não informa perfil existente", 400);
	if (kind === "UPDATE" && !yieldProfileId)
		throw new HttpException("Informe o perfil que a sugestão altera", 400);
	return withRawTransaction(async () => {
		await queryRaw("SELECT pg_advisory_xact_lock(hashtext($1))", [`yield-profile-proposals:${authorId}`]);
		const [pending] = await queryRaw<{ total: number }>(
			`SELECT COUNT(*)::int AS "total" FROM "YieldProfileProposal" WHERE "authorId"=$1 AND "status"='PENDING'`,
			[authorId],
		);
		if ((pending?.total ?? 0) >= MAX_PENDING_PROPOSALS_PER_USER)
			throw new HttpException("Aguarde a revisão das sugestões pendentes antes de enviar novas", 429);
		const existing = yieldProfileId ? await visibleYieldProfile(authorId, yieldProfileId) : null;
		if (existing?.institutionId) await visibleInstitution(authorId, existing.institutionId);
		const values = await profileValues(input, existing, id => visibleInstitution(authorId, id));
		const id = crypto.randomUUID();
		await queryRaw(
			`INSERT INTO "YieldProfileProposal" ("id","yieldProfileId","authorId","kind","baseVersion","payload","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
			[id, existing?.id ?? null, authorId, kind, existing?.version ?? null, JSON.stringify(values)],
		);
		await queryRaw(
			`INSERT INTO "AppNotification" ("id","userId","type","payload") SELECT gen_random_uuid()::text,"id",'YIELD_PROFILE_REVIEW',$1::jsonb FROM "user" WHERE "role" IN ('ADMIN','OWNER')`,
			[JSON.stringify({ proposalId: id })],
		);
		return { id, status: "PENDING" };
	});
}

export const listYieldProfileProposals = (authorId: string) =>
	queryRaw<YieldProfileProposalReturn>(
		`SELECT "id","yieldProfileId","kind","status","payload","reason","reviewedAt","createdAt" FROM "YieldProfileProposal" WHERE "authorId"=$1 ORDER BY "createdAt" DESC`,
		[authorId],
	);

export const listPendingYieldProfileProposals = () =>
	queryRaw<YieldProfileReviewProposalReturn>(
		`SELECT p."id",p."yieldProfileId",p."kind",p."status",p."payload",p."reason",p."reviewedAt",p."createdAt",p."baseVersion",p."authorId",u."name" AS "authorName",
		 CASE WHEN yp."id" IS NULL THEN NULL ELSE json_build_object(
		  'id',yp."id",'institutionId',yp."institutionId",'name',yp."name",'version',yp."version",'yieldReferenceType',yp."yieldReferenceType",
		  'yieldReferencePercentage',yp."yieldReferencePercentage"::float8,'yieldFixedRate',yp."yieldFixedRate"::float8,'yieldPeriod',yp."yieldPeriod",
		  'yieldTaxIds',yp."yieldTaxIds",'yieldTaxModes',yp."yieldTaxModes",'yieldTaxRate',yp."yieldTaxRate"::float8) END AS "current"
		 FROM "YieldProfileProposal" p LEFT JOIN "user" u ON u."id"=p."authorId" LEFT JOIN "YieldProfile" yp ON yp."id"=p."yieldProfileId"
		 WHERE p."status"='PENDING' ORDER BY p."createdAt",p."id"`,
	);

export async function reviewYieldProfileProposal(
	reviewerId: string,
	id: string,
	action: "APPROVE" | "REJECT",
	reason?: string,
	confirmedVersion?: number,
) {
	const result = await withRawTransaction(async () => {
		const [proposal] = await queryRaw<{
			authorId: string;
			baseVersion: null | number;
			kind: string;
			payload: YieldProfileInput;
			status: string;
			yieldProfileId: null | string;
		}>(`SELECT * FROM "YieldProfileProposal" WHERE "id"=$1 FOR UPDATE`, [id]);
		if (!proposal) throw new HttpException("Sugestão não encontrada", 404);
		if (proposal.status !== "PENDING") throw new HttpException("Sugestão já revisada", 409);
		if (action === "REJECT" && !reason?.trim())
			throw new HttpException("Informe o motivo da rejeição", 400);
		const usage: { accountId: string; date: string; institutionId: null | string }[] = [];
		if (action === "APPROVE") {
			if (proposal.kind === "CREATE") {
				const values = await profileValues(proposal.payload, null, assertInstitutionExists);
				await insertYieldProfile(values);
			} else if (proposal.kind === "UPDATE") {
				const [profile] = await queryRaw<{
					id: string;
					version: number;
					yieldTaxIds: string[];
				}>(`SELECT "id","version","yieldTaxIds" FROM "YieldProfile" WHERE "id"=$1 FOR UPDATE`, [
					proposal.yieldProfileId,
				]);
				if (!profile) throw new HttpException("Perfil de conta não encontrado", 404);
				if (
					proposal.baseVersion !== null &&
					proposal.baseVersion !== profile.version &&
					confirmedVersion !== profile.version
				)
					throw new HttpException("Versão alterada. Revise as diferenças antes de publicar", 409);
				const values = await profileValues(proposal.payload, profile, assertInstitutionExists);
				const used = await profileUsage(profile.id);
				assertUsageWithinInstitution(used, values.institutionId);
				await updateYieldProfileRow(profile.id, values);
				usage.push(...used);
			} else throw new HttpException("Tipo de sugestão não suportado", 400);
		}
		const status = action === "REJECT" ? "REJECTED" : "APPROVED";
		await queryRaw(
			`UPDATE "YieldProfileProposal" SET "status"=$2,"reviewerId"=$3,"reason"=$4,"reviewedAt"=NOW(),"updatedAt"=NOW() WHERE "id"=$1`,
			[id, status, reviewerId, reason ?? null],
		);
		await queryRaw(
			`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'YIELD_PROFILE_REVIEW_RESULT',$3)`,
			[
				crypto.randomUUID(),
				proposal.authorId,
				JSON.stringify({ proposalId: id, reason: reason ?? null, status }),
			],
		);
		return { status, usage };
	});
	for (const account of result.usage) await replayAccountFrom(account.accountId, account.date);
	return { id, status: result.status };
}
