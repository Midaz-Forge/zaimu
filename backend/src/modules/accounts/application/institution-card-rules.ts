import { cashbackRulesProblem } from "@zaimu/finance/cashback-rules";
import {
	cardRuleValues,
	defaultCardRules,
	defaultLoanRules,
	type InstitutionCardRules,
	type InstitutionProfileRules,
	rewardInternationalRate,
	rewardSpending,
} from "@zaimu/finance/institution-card-rules";
import { isCryptoAsset } from "@zaimu/finance/money";
import { businessNow } from "@zaimu/finance/time-zone";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { businessDateSql } from "~/shared/infra/sql/business-date";
import { assertCashbackSettings } from "../domain/assert-cashback-settings";
import { ensureAccountAssetCatalog } from "./account-assets";

/**
 * What the profile active on `date` changes in the institution's rules, as jsonb; NULL when it changes nothing.
 * Trusted SQL aliases only. Transferred accounts keep the profiles they had with the previous owner.
 */
export function institutionProfileRulesSql(account = "a", date = businessDateSql) {
	const context = `(to_jsonb(${account})->'transferredProfileContext')`;
	const archivedProfile = `COALESCE((SELECT change->>'profileId' FROM jsonb_array_elements(COALESCE(${context}->'institutionProfileChanges','[]'::jsonb)) change WHERE (change->>'effectiveDate')::date<=${date} ORDER BY change->>'effectiveDate' DESC LIMIT 1),${context}->>'defaultInstitutionProfileId')`;
	const live = `(SELECT p."creditCardRules" FROM "FinancialInstitutionProfile" p WHERE p."id"=COALESCE(${archivedProfile},(SELECT h."profileId" FROM "UserInstitutionProfileChange" h JOIN "UserFinancialInstitution" l ON l.id=h."linkId" WHERE l."userId"=${account}."userId" AND l."institutionId"=${account}."institutionId" AND h."effectiveDate"<=${date} ORDER BY h."effectiveDate" DESC LIMIT 1),(SELECT d.id FROM "FinancialInstitutionProfile" d WHERE d."institutionId"=${account}."institutionId" AND d."isDefault" LIMIT 1)))`;
	return `COALESCE((SELECT nullif(profile->'creditCardRules','null'::jsonb) FROM jsonb_array_elements(COALESCE(${context}->'cardRulesProfiles','[]'::jsonb)) profile WHERE profile->>'id'=${archivedProfile}),nullif((${live})::jsonb,'null'::jsonb))`;
}

/** The institution's rules with the active profile's on top; mirrors `mergeProfileRules`. */
export function institutionCardRulesSql(account = "a", date = businessDateSql) {
	const baseRules = `COALESCE(CASE WHEN jsonb_typeof(layer.base->'cashbackRules')='array' THEN layer.base->'cashbackRules' END,'[]'::jsonb)`;
	const ownRules = `COALESCE(CASE WHEN jsonb_typeof(layer.own->'cashbackRules')='array' THEN layer.own->'cashbackRules' END,'[]'::jsonb)`;
	// Additive list: profile rules join the institution's; a profile rule with the same id replaces it in place.
	const mergedRules = `COALESCE((SELECT jsonb_agg(merged.rule ORDER BY merged.sort_order) FROM (SELECT institution_rule.value AS rule,institution_rule.ord AS sort_order FROM jsonb_array_elements(${baseRules}) WITH ORDINALITY institution_rule(value,ord) WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${ownRules}) own_rule WHERE own_rule->>'id'=institution_rule.value->>'id') UNION ALL SELECT own_rule.value AS rule,1000000+own_rule.ord AS sort_order FROM jsonb_array_elements(${ownRules}) WITH ORDINALITY own_rule(value,ord)) merged),'[]'::jsonb)`;
	const own = `(layer.own || CASE WHEN jsonb_typeof(layer.own->'cashbackRules')='array' THEN jsonb_build_object('cashbackRules',${mergedRules}) ELSE '{}'::jsonb END)`;
	return `(SELECT '${JSON.stringify(defaultCardRules)}'::jsonb || layer.base || ${own} || CASE WHEN jsonb_typeof(layer.own->'loan')='object' THEN jsonb_build_object('loan','${JSON.stringify(defaultLoanRules)}'::jsonb || COALESCE(nullif(layer.base->'loan','null'::jsonb),'{}'::jsonb) || (layer.own->'loan')) ELSE '{}'::jsonb END FROM (SELECT COALESCE(nullif((SELECT i."creditCardRules" FROM "FinancialInstitution" i WHERE i.id=${account}."institutionId")::jsonb,'null'::jsonb),'{}'::jsonb) AS base,COALESCE(${institutionProfileRulesSql(account, date)},'{}'::jsonb) AS own OFFSET 0) layer)`;
}

/** Closing rule of a card; `profile` is a jsonb of `institutionProfileRulesSql` and `institution` a table alias. */
export const closingInclusiveSql = (profile: string, institution: string) =>
	`COALESCE((${profile}->>'creditStatementClosingInclusive')::boolean,${institution}."creditStatementClosingInclusive",false)`;
/** Select list with every invoice rule of a card, named as in the credit book; mirrors `resolveInstitutionInvoiceRules`. */
export function invoiceRulesSql(profile: string, institution: string) {
	const refund = (key: string) =>
		`CASE WHEN jsonb_exists(${profile},'${key}') THEN ${profile}->>'${key}' ELSE ${institution}."${key}"::text END`;
	return `${refund("creditRefundSameStatementPolicy")} AS "sameStatementRefundPolicy", ${refund("creditRefundLaterStatementPolicy")} AS "laterStatementRefundPolicy", COALESCE((${profile}->>'creditInstallmentRemainderOnFirst')::boolean,${institution}."creditInstallmentRemainderOnFirst",false) AS "installmentRemainderOnFirst", ${closingInclusiveSql(profile, institution)} AS "statementClosingInclusive"`;
}
/** Join that resolves the profile once per account; read it as `profile_rules.value`. */
export const profileRulesJoinSql = (account: string) =>
	`LEFT JOIN LATERAL (SELECT ${institutionProfileRulesSql(account)} AS value) profile_rules ON true`;
export function workingDueDateSql(account = "a", date = businessDateSql) {
	return `COALESCE((${institutionCardRulesSql(account, date)}->>'workingDueDate')::boolean,false)`;
}
export async function accountCardRules(accountId: string, date = businessNow().toISOString().slice(0, 10)) {
	const [row] = await queryRaw<{ rules: InstitutionCardRules }>(
		`SELECT ${institutionCardRulesSql("a", "$2::date")} AS rules FROM "FinancialAccount" a WHERE a.id=$1`,
		[accountId, date],
	);
	return row?.rules ?? defaultCardRules;
}
export async function institutionCardRules(userId: string, institutionId: string | null | undefined) {
	if (!institutionId) return defaultCardRules;
	const [row] = await queryRaw<{ rules: InstitutionCardRules }>(
		`SELECT ${institutionCardRulesSql("a")} AS rules FROM (SELECT $1::varchar AS "userId",$2::varchar AS "institutionId") a`,
		[userId, institutionId],
	);
	return row?.rules ?? defaultCardRules;
}
/** Points and cashback accounts hold no crypto (the database refuses it): only a rule with a crypto account can. */
const bookedInCrypto = (reward: NonNullable<InstitutionCardRules["cashback"]>) =>
	reward.kind === "CASHBACK" && Boolean(reward.assetCode && isCryptoAsset(reward.assetCode));

export function assertInstitutionCardRules(rules: InstitutionCardRules | InstitutionProfileRules | null) {
	const problem = cashbackRulesProblem(rules, isCryptoAsset);
	if (problem) throw new HttpException(problem, 400);
	if (!rules?.cashback) return;
	const reward = rules.cashback;
	if (bookedInCrypto(reward))
		throw new HttpException(
			"Para receber em criptomoeda, crie uma regra de cashback com destino em conta Cripto",
			400,
		);
	assertCashbackSettings(cardRuleValues({ ...defaultCardRules, cashback: reward }));
	if ((reward.conversionPoints === null) !== (reward.conversionAmount === null))
		throw new HttpException("Informe pontos e valor da conversão juntos", 400);
	if (reward.kind === "CASHBACK" && reward.conversionPoints !== null)
		throw new HttpException("Conversão é exclusiva para pontos", 400);
	if (reward.kind === "CASHBACK" && reward.conversionCurrency !== undefined)
		throw new HttpException("Moeda da conversão é exclusiva para pontos", 400);
	if (reward.conversionCurrency !== undefined && reward.conversionPoints === null)
		throw new HttpException("Informe pontos e valor da conversão juntos", 400);
	if (reward.conversionCurrency !== undefined && isCryptoAsset(reward.conversionCurrency))
		throw new HttpException("A conversão de pontos deve usar moeda fiduciária", 400);
	if ((reward.spendAmount === undefined) !== (reward.spendCurrency === undefined))
		throw new HttpException("Informe moeda e valor gasto juntos", 400);
	if (reward.kind === "CASHBACK" && reward.spendCurrency !== undefined)
		throw new HttpException("Moeda e valor gasto são exclusivos para pontos", 400);
	if (reward.spendCurrency !== undefined && isCryptoAsset(reward.spendCurrency))
		throw new HttpException("O gasto que gera pontos deve usar moeda fiduciária", 400);
	if (reward.kind === "POINTS" && reward.internationalRate !== undefined)
		throw new HttpException("Cashback internacional é exclusivo de cashback", 400);
	if (reward.internationalRate !== undefined && !(reward.internationalRate > 0))
		throw new HttpException("O cashback internacional deve ser maior que zero", 400);
}

export type RawQuery = Parameters<Parameters<typeof withRawTransaction>[0]>[0];

/** Writes rules inside the caller's transaction; the caller owns the institution lock and events. */
export async function writeInstitutionCardRules(
	query: RawQuery,
	institutionId: string,
	rules: InstitutionCardRules | InstitutionProfileRules | null,
	profileId?: string,
	bumpVersion = true,
) {
	if (profileId) {
		const [profile] = await query(
			`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$3::json,"updatedAt"=NOW() WHERE id=$1 AND "institutionId"=$2 RETURNING id`,
			[profileId, institutionId, rules === null ? null : JSON.stringify(rules)],
		);
		if (!profile) throw new HttpException("Perfil não encontrado", 404);
	} else
		await query(`UPDATE "FinancialInstitution" SET "creditCardRules"=$2::json WHERE id=$1`, [
			institutionId,
			JSON.stringify(rules ?? defaultCardRules),
		]);
	if (bumpVersion)
		await query(`UPDATE "FinancialInstitution" SET version=version+1,"updatedAt"=NOW() WHERE id=$1`, [
			institutionId,
		]);
}

/** Destination is internal bookkeeping, never a user-selectable benefit setting. */
export async function rewardAccountForRules(accountId: string, rules: InstitutionCardRules) {
	// A crypto reward saved before it was refused would fail every purchase of the card.
	if (!rules.cashback || bookedInCrypto(rules.cashback)) return null;
	const reward = rules.cashback;
	return withRawTransaction(async query => {
		const [source] = await query<{
			userId: string;
			institutionId: string | null;
			currency: string;
			countryCode: string | null;
		}>(
			`SELECT a."userId",a."institutionId",c.currency,a."countryCode" FROM "FinancialAccount" a JOIN "CreditCard" c ON c."financialAccountId"=a.id WHERE a.id=$1`,
			[accountId],
		);
		if (!source) throw new HttpException("Conta não encontrada", 404);
		const assetCode = reward.assetCode ?? source.currency;
		const conversionCurrency = reward.conversionCurrency ?? source.currency;
		await ensureAccountAssetCatalog(assetCode);
		const [asset] = await query<{ code: string }>(`SELECT code FROM "Asset" WHERE code=$1`, [assetCode]);
		if (!asset) throw new HttpException("Ativo de recompensa indisponível", 400);
		await query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
			`card-rewards:${source.userId}:${source.institutionId}:${assetCode}:${reward.kind}`,
		]);
		const [existing] = await query<{ id: string }>(
			`SELECT a.id FROM "FinancialAccount" a JOIN "RewardsAccount" r ON r."financialAccountId"=a.id WHERE a."userId"=$1 AND a."institutionId" IS NOT DISTINCT FROM $2 AND r."assetCode"=$3 AND a.name IS NULL AND a."restrictedStoreId" IS NULL AND r.kind=$4 AND r."conversionCurrency"=$7 AND r."conversionPoints" IS NOT DISTINCT FROM $5::numeric AND r."conversionAmount" IS NOT DISTINCT FROM $6::numeric ORDER BY a.id LIMIT 1`,
			[
				source.userId,
				source.institutionId,
				assetCode,
				reward.kind,
				reward.conversionPoints,
				reward.conversionAmount,
				conversionCurrency,
			],
		);
		if (existing) return existing.id;
		const id = crypto.randomUUID();
		await query(
			`INSERT INTO "FinancialAccount" (id,"userId","institutionId",name,type,"countryCode","updatedAt") VALUES ($1,$2,$3,NULL,'REWARDS',$4,NOW())`,
			[id, source.userId, source.institutionId, source.countryCode],
		);
		await query(
			`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode",balance) VALUES ($1,$2,0) ON CONFLICT DO NOTHING`,
			[id, assetCode],
		);
		await query(
			`INSERT INTO "RewardsAccount" (id,"financialAccountId",kind,"initialBalance","conversionPoints","conversionAmount","conversionCurrency","assetCode","updatedAt") VALUES ($1,$2,$3,0,$4,$5,$7,$6,NOW())`,
			[
				crypto.randomUUID(),
				id,
				reward.kind,
				reward.conversionPoints,
				reward.conversionAmount,
				assetCode,
				conversionCurrency,
			],
		);
		return id;
	});
}
export async function cardRulesForPurchase(cardId: string, userId: string, date: string) {
	const [card] = await queryRaw<{ financialAccountId: string }>(
		`SELECT c."financialAccountId" FROM "CreditCard" c JOIN "FinancialAccount" a ON a.id=c."financialAccountId" WHERE c.id=$1 AND a."userId"=$2`,
		[cardId, userId],
	);
	if (!card) throw new HttpException("Cartão não encontrado", 404);
	const rules = await accountCardRules(card.financialAccountId, date);
	return {
		...cardRuleValues(rules),
		...rewardSpending(rules),
		...rewardInternationalRate(rules),
		cashbackAccountId: await rewardAccountForRules(card.financialAccountId, rules),
	};
}

export function cardRuleValuesSql(account = "account") {
	// Resolve the profile once: repeating this expression inflates PostgreSQL JIT compilation.
	const rules = institutionCardRulesSql(account);
	const yieldRate = `COALESCE((value#>>'{cashback,yieldFixedRate}')::numeric,CASE WHEN value#>>'{cashback,yieldReferenceRate}' IS NOT NULL AND value#>>'{cashback,yieldReferencePercentage}' IS NOT NULL THEN (value#>>'{cashback,yieldReferenceRate}')::numeric*(value#>>'{cashback,yieldReferencePercentage}')::numeric/100 END)`;
	return `(WITH resolved_card_rules AS MATERIALIZED (SELECT ${rules} AS value)
 SELECT jsonb_build_object('workingDueDate',COALESCE((value->>'workingDueDate')::boolean,false),'cashbackRate',(value#>>'{cashback,rate}')::numeric,'cashbackYieldPeriod',value#>>'{cashback,yieldPeriod}','cashbackYieldReferenceRate',${yieldRate},'cashbackYieldReferencePercentage',CASE WHEN ${yieldRate} IS NULL THEN NULL ELSE 100 END)
 FROM resolved_card_rules)`;
}

export async function cardRulesByAccount(accountIds: string[]) {
	if (!accountIds.length) return new Map<string, ReturnType<typeof cardRuleValues>>();
	const rows = await queryRaw<{ id: string; rules: InstitutionCardRules }>(
		`SELECT a.id,${institutionCardRulesSql()} AS rules FROM "FinancialAccount" a WHERE a.id=ANY($1)`,
		[accountIds],
	);
	return new Map(rows.map(row => [row.id, cardRuleValues(row.rules ?? defaultCardRules)]));
}
