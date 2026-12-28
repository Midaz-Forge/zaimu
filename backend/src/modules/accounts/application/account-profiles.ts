import { businessNow } from "@zaimu/finance/time-zone";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { assertTaxSelection } from "~/modules/taxes/catalog";
import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";
import { assertFinancialAccountYieldSettings } from "../domain/assert-financial-account-yield-settings";
import {
	firstProfileDifference,
	orderedProfilePeriods,
	type ProfilePeriod,
	profilePeriodChanges,
} from "../domain/profile-periods";
import type {
	AccountProfilesReturn,
	YieldProfileInput,
	YieldProfileReturn,
} from "../infra/dto/account-profile";
import { visibleInstitution } from "./universal-institutions";

/** Stands for the account's own rule or its institution's; stored as a change without any profile. */
export const DEFAULT_ACCOUNT_PROFILE = "default";

type ProfileOption = (typeof AccountProfilesReturn.static)["profiles"][number];

const yieldProfileColumns = `"id","institutionId","name","yieldReferenceType","yieldReferencePercentage"::float8 AS "yieldReferencePercentage","yieldFixedRate"::float8 AS "yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate"::float8 AS "yieldTaxRate"`;

/** Profiles an account may use: the default, its institution's and its owner's, generic or for that institution. */
async function accountProfileOptions(ownerId: string, institutionId: null | string) {
	const rows = await queryRaw<ProfileOption>(
		`SELECT "id",false AS "isDefault",'INSTITUTION' AS "kind","name" FROM "FinancialInstitutionProfile" WHERE "institutionId"=$2 AND NOT "isDefault"
		 UNION ALL SELECT "id",false,'PERSONAL',"name" FROM "YieldProfile" WHERE "userId"=$1 AND ("institutionId" IS NULL OR "institutionId"=$2)
		 ORDER BY "kind","name"`,
		[ownerId, institutionId],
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

export async function getAccountProfiles(ownerId: string, accountId: string) {
	const account = await profileAccount(accountId);
	const [profiles, changes] = await Promise.all([
		accountProfileOptions(ownerId, account.institutionId),
		storedChanges(accountId),
	]);
	return {
		history: changes.map(change => ({ effectiveDate: change.date, profileId: change.profileId })),
		profiles,
	};
}

/** Replays from `date`; a frozen historical rule stops covering the days from then on. */
async function replayAccountFrom(accountId: string, date: string) {
	await queryRaw(
		`UPDATE "FinancialAccount" SET "historicalYieldSettings" = jsonb_set("historicalYieldSettings"::jsonb, '{throughDate}', to_jsonb(($2::date - 1)::text)) WHERE "id" = $1 AND "historicalYieldSettings"->>'throughDate' >= $2::text`,
		[accountId, date],
	);
	await enqueueAccountYieldRecalculation(
		accountId,
		new Date(`${date}T00:00:00`),
		`account-profile:${crypto.randomUUID()}`,
	);
}

/** Replaces the account's whole profile timeline. Runs inside the caller's transaction. */
export async function saveAccountProfilePeriods(ownerId: string, accountId: string, input: ProfilePeriod[]) {
	const periods = orderedProfilePeriods(input);
	const account = await profileAccount(accountId);
	const options = new Map(
		(await accountProfileOptions(ownerId, account.institutionId)).map(option => [option.id, option]),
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
					yieldProfileId: idOf(change.profileId, "PERSONAL"),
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

export const listYieldProfiles = (userId: string) =>
	queryRaw<YieldProfileReturn>(
		`SELECT ${yieldProfileColumns} FROM "YieldProfile" WHERE "userId"=$1 ORDER BY "name"`,
		[userId],
	);

async function assertYieldProfile(userId: string, input: YieldProfileInput, id: null | string) {
	assertFinancialAccountYieldSettings({ ...input, type: "CHECKING" });
	if (input.yieldFixedRate == null && !input.yieldReferenceType)
		throw new HttpException("Informe a taxa de referência, a taxa fixa ou ambas", 400);
	if (input.institutionId) await visibleInstitution(userId, input.institutionId);
	const rows = await queryRaw<{ id: string; name: string; yieldTaxIds: string[] }>(
		`SELECT "id","name","yieldTaxIds" FROM "YieldProfile" WHERE "userId"=$1`,
		[userId],
	);
	const existing = rows.find(row => row.id === id);
	if (id && !existing) throw new HttpException("Perfil de conta não encontrado", 404);
	const name = input.name.trim();
	if (rows.some(row => row.id !== id && row.name.toLowerCase() === name.toLowerCase()))
		throw new HttpException("Já existe um perfil com este nome", 409);
	await assertTaxSelection(input.yieldTaxIds, existing?.yieldTaxIds ?? [], businessNow());
	return [
		input.institutionId ?? null,
		name,
		input.yieldReferenceType ?? null,
		input.yieldReferencePercentage ?? null,
		input.yieldFixedRate ?? null,
		input.yieldPeriod ?? null,
		input.yieldTaxIds ?? [],
		input.yieldTaxModes ? JSON.stringify(input.yieldTaxModes) : null,
		input.yieldTaxRate ?? null,
	];
}

export async function createYieldProfile(userId: string, input: YieldProfileInput) {
	const values = await assertYieldProfile(userId, input, null);
	const [profile] = await queryRaw<YieldProfileReturn>(
		`INSERT INTO "YieldProfile" ("id","userId","institutionId","name","yieldReferenceType","yieldReferencePercentage","yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate")
		 VALUES ($1,$2,$3,$4,$5::"ReferenceRateType",$6,$7,$8::"FinancialAccountYieldPeriod",$9::varchar[],$10::json,$11) RETURNING ${yieldProfileColumns}`,
		[crypto.randomUUID(), userId, ...values],
	);
	return profile!;
}

/** First day each account uses a profile: every later day may depend on it. */
const profileUsage = (id: string) =>
	queryRaw<{ accountId: string; date: string; institutionId: null | string }>(
		`SELECT change."financialAccountId" AS "accountId",MIN(change."effectiveDate")::text AS "date",account."institutionId"
		 FROM "FinancialAccountProfileChange" change JOIN "FinancialAccount" account ON account."id"=change."financialAccountId"
		 WHERE change."yieldProfileId"=$1 GROUP BY change."financialAccountId",account."institutionId"`,
		[id],
	);

export async function updateYieldProfile(userId: string, id: string, input: YieldProfileInput) {
	const values = await assertYieldProfile(userId, input, id);
	const usage = await profileUsage(id);
	if (input.institutionId && usage.some(account => account.institutionId !== input.institutionId))
		throw new HttpException("Este perfil é usado por uma conta de outra instituição", 409);
	const [profile] = await queryRaw<YieldProfileReturn>(
		`UPDATE "YieldProfile" SET "institutionId"=$3,"name"=$4,"yieldReferenceType"=$5::"ReferenceRateType","yieldReferencePercentage"=$6,"yieldFixedRate"=$7,"yieldPeriod"=$8::"FinancialAccountYieldPeriod","yieldTaxIds"=$9::varchar[],"yieldTaxModes"=$10::json,"yieldTaxRate"=$11,"updatedAt"=NOW()
		 WHERE "id"=$1 AND "userId"=$2 RETURNING ${yieldProfileColumns}`,
		[id, userId, ...values],
	);
	for (const account of usage) await replayAccountFrom(account.accountId, account.date);
	return profile!;
}

/** The foreign key clears the periods that used it, which then follow the default rule. */
export async function deleteYieldProfile(userId: string, id: string) {
	const [owned] = await queryRaw(
		`SELECT "id" FROM "YieldProfile" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE`,
		[id, userId],
	);
	if (!owned) throw new HttpException("Perfil de conta não encontrado", 404);
	const usage = await profileUsage(id);
	await queryRaw(`DELETE FROM "YieldProfile" WHERE "id"=$1`, [id]);
	for (const account of usage) await replayAccountFrom(account.accountId, account.date);
}

/** A transferred account keeps its timeline, now on copies of the personal profiles owned by the recipient. */
export async function copyYieldProfilesToRecipient(
	recipientId: string,
	accountIds: string[],
	institutionIds: ReadonlyMap<string, string>,
) {
	const used = await queryRaw<{ id: string; institutionId: null | string; name: string }>(
		`SELECT DISTINCT profile."id",profile."institutionId",profile."name" FROM "YieldProfile" profile JOIN "FinancialAccountProfileChange" change ON change."yieldProfileId"=profile."id" WHERE change."financialAccountId"=ANY($1::text[])`,
		[accountIds],
	);
	if (!used.length) return;
	const names = new Set(
		(
			await queryRaw<{ name: string }>(`SELECT "name" FROM "YieldProfile" WHERE "userId"=$1`, [
				recipientId,
			])
		).map(row => row.name.toLowerCase()),
	);
	for (const profile of used) {
		let name = profile.name;
		for (let suffix = 2; names.has(name.toLowerCase()); suffix++)
			name = `${profile.name.slice(0, 90)} (${suffix})`;
		names.add(name.toLowerCase());
		const id = crypto.randomUUID();
		await queryRaw(
			`INSERT INTO "YieldProfile" ("id","userId","institutionId","name","yieldReferenceType","yieldReferencePercentage","yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate")
			 SELECT $2,$3,$4,$5,"yieldReferenceType","yieldReferencePercentage","yieldFixedRate","yieldPeriod","yieldTaxIds","yieldTaxModes","yieldTaxRate" FROM "YieldProfile" WHERE "id"=$1`,
			[
				profile.id,
				id,
				recipientId,
				profile.institutionId
					? (institutionIds.get(profile.institutionId) ?? profile.institutionId)
					: null,
				name,
			],
		);
		await queryRaw(
			`UPDATE "FinancialAccountProfileChange" SET "yieldProfileId"=$2 WHERE "yieldProfileId"=$1 AND "financialAccountId"=ANY($3::text[])`,
			[profile.id, id, accountIds],
		);
	}
}
