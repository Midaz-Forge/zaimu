import {
	type CashbackPurchase,
	type CashbackRule,
	cashbackRuleRate,
	matchCashbackRules,
} from "@zaimu/finance/cashback-rules";
import type { CashbackYield } from "@zaimu/finance/institution-card-rules";
import { institutionCardRulesSql } from "~/modules/accounts/application/institution-card-rules";
import { rewardSnapshot } from "~/modules/creditCards/application/cashback-snapshot";
import { convertAssetAmount } from "~/modules/currencies/infra/asset-exchange";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { HttpException } from "~/shared/errors";
import { serviceNamespace } from "~/shared/infra/service-namespace";
import {
	creditReward,
	deleteReward,
	isPositive,
	moveAutomaticCredit,
	syncReversals,
	toCents,
} from "./cashback-credits";
import {
	type CashbackRefund,
	type CashbackRewardRow,
	type CashbackSource,
	type RawQuery,
	rewardColumns,
} from "./cashback-types";
import { ruleDestination } from "./reward-destination";
import { rewardPrincipal } from "./reward-snapshot";

export interface CashbackSourceRow extends Record<string, unknown> {
	cardId: string | null;
	cardTier: string | null;
	currency: string;
	date: string;
	/** False for card payments, loan installments and refinanced balances: they are not purchases. */
	eligible: boolean;
	id: string;
	institutionId: string | null;
	/** Currency the purchase was made in; differs from the card's on international purchases. */
	originalCurrency: string;
	storeName: string | null;
	tags: string[];
	total: string;
	userId: string;
}
export interface ChangedSource {
	/** The store, date or payment changed (or the purchase is new): choose the rules again. */
	rematch: boolean;
	source: CashbackSource;
}

const sourceKey = (source: CashbackSource) =>
	"creditPurchaseId" in source
		? { column: "creditPurchaseId" as const, id: source.creditPurchaseId }
		: { column: "transactionId" as const, id: source.transactionId };

const sourceSql = {
	creditPurchaseId: `SELECT p."id",p."userId",p."creditCardId" AS "cardId",c."cardTier",p."bookingCurrency" AS "currency",p."currency" AS "originalCurrency",to_char(p."purchaseDate",'YYYY-MM-DD') AS "date",a."institutionId",p."storeName",p."totalAmount"::text AS "total",COALESCE((SELECT array_agg(ta."tag" ORDER BY ta."tag") FROM "TagAssignment" ta WHERE ta."entityType"='CREDIT_PURCHASE' AND ta."entityId"=p."id"),'{}'::text[]) AS "tags",
		 (p."refinancingFeeAmount" IS NULL AND NOT EXISTS(SELECT 1 FROM "CreditInstallmentRecord" i WHERE i."settledByPurchaseId"=p."id") AND NOT EXISTS(SELECT 1 FROM "CreditStatementCharge" c WHERE c."settledByPurchaseId"=p."id")) AS "eligible"
		 FROM "CreditPurchaseRecord" p JOIN "CreditCard" c ON c."id"=p."creditCardId" JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE p."id"=ANY($1::varchar[])`,
	transactionId: `SELECT t."id",t."userId",NULL::text AS "cardId",NULL::text AS "cardTier",t."bookingCurrency" AS "currency",t."bookingCurrency" AS "originalCurrency",to_char(t."date",'YYYY-MM-DD') AS "date",a."institutionId",t."storeName",t."amount"::text AS "total",COALESCE((SELECT array_agg(ta."tag" ORDER BY ta."tag") FROM "TagAssignment" ta WHERE ta."entityType"='TRANSACTION' AND ta."entityId"=t."id"),'{}'::text[]) AS "tags",
		 (t."type"='EXPENSE' AND t."paymentCreditCardId" IS NULL AND COALESCE(btrim(t."storeName"),'')<>'' AND asset."kind"='FIAT'
		 AND NOT EXISTS(SELECT 1 FROM "LoanPayment" l WHERE l."transactionId"=t."id")) AS "eligible"
		 FROM "Transaction" t LEFT JOIN "FinancialAccount" a ON a."id"=t."originFinancialAccountId" LEFT JOIN "Asset" asset ON asset."code"=t."bookingCurrency" WHERE t."id"=ANY($1::varchar[])`,
};

export async function loadCashbackSource(query: RawQuery, source: CashbackSource) {
	const { column, id } = sourceKey(source);
	const [row] = await query<CashbackSourceRow>(sourceSql[column], [[id]]);
	return row;
}

export const loadRefunds = (query: RawQuery, creditPurchaseId: string | null) =>
	creditPurchaseId
		? query<CashbackRefund>(
				`SELECT "id","amount"::text AS "amount",to_char("creditDate",'YYYY-MM-DD') AS "date" FROM "CreditRefundRecord" WHERE "purchaseId"=$1 AND "deletedAt" IS NULL ORDER BY "creditDate","createdAt","id"`,
				[creditPurchaseId],
			)
		: Promise.resolve([] as CashbackRefund[]);

export const addDays = (date: string, days: number) => {
	const next = new Date(`${date}T00:00:00Z`);
	next.setUTCDate(next.getUTCDate() + days);
	return next.toISOString().slice(0, 10);
};

/** Reward in its asset by the quote of the purchase date; null while there is no quote, and the worker retries. */
export async function rewardAmount(
	sourceAmount: string,
	currency: string,
	{ assetCode, networkId }: { assetCode: string; networkId: string | null },
	date: string,
) {
	try {
		return await convertAssetAmount(sourceAmount, currency, assetCode, date, { to: networkId });
	} catch (error) {
		if (error instanceof HttpException) throw error;
		console.warn(`Cashback quote unavailable: ${currency}-${assetCode} on ${date}`);
		return null;
	}
}

interface InstitutionRules {
	cashbackYield: CashbackYield | null;
	institutionId: string;
	rules: CashbackRule[];
}

/** Rules and global yield the user's institutions offered on each date, through the active profile then. */
async function rulesByDate(query: RawQuery, userId: string, dates: string[]) {
	const rows = await query<{
		cashbackYield: CashbackYield | null;
		date: string;
		institutionId: string;
		rules: CashbackRule[] | null;
	}>(
		`SELECT a."institutionId",a."date"::text AS "date",${institutionCardRulesSql("a", 'a."date"')}->'cashbackRules' AS "rules",${institutionCardRulesSql("a", 'a."date"')}->'cashbackYield' AS "cashbackYield" FROM (
		 SELECT $1::varchar AS "userId",i."id" AS "institutionId",day."date" FROM "FinancialInstitution" i CROSS JOIN unnest($2::date[]) day("date")
		 WHERE i."id" IN (SELECT "institutionId" FROM "UserFinancialInstitution" WHERE "userId"=$1 UNION SELECT "institutionId" FROM "FinancialAccount" WHERE "userId"=$1)
		 AND (i."creditCardRules"::text LIKE '%"cashbackRules"%' OR EXISTS(SELECT 1 FROM "FinancialInstitutionProfile" p WHERE p."institutionId"=i."id" AND p."creditCardRules"::text LIKE '%"cashbackRules"%'))
		) a`,
		[userId, dates],
	);
	const offers = new Map<string, InstitutionRules[]>();
	for (const { cashbackYield, date, institutionId, rules } of rows) {
		if (!Array.isArray(rules) || !rules.length) continue;
		offers.set(date, [
			...(offers.get(date) ?? []),
			{
				cashbackYield:
					cashbackYield &&
					typeof cashbackYield.fixedRate === "number" &&
					cashbackYield.fixedRate > 0
						? cashbackYield
						: null,
				institutionId,
				rules,
			},
		]);
	}
	return offers;
}

/** Identity of each store name: a renamed or merged name leads to the store that replaced it. */
async function storeIdentities(query: RawQuery, names: (string | null)[]) {
	const normalized = (name: string) => normalizeStoreName(name).normalizedName;
	const known = [...new Set(names.flatMap(name => (name ? [normalized(name)] : [])))];
	const rows = await query<{ kept: string; normalizedName: string }>(
		`SELECT "normalizedName",COALESCE("mergedIntoId","id") AS "kept" FROM "Store" WHERE "normalizedName"=ANY($1::varchar[])`,
		[known],
	);
	const kept = new Map(rows.map(row => [row.normalizedName, row.kept]));
	return (name: string) => kept.get(normalized(name)) ?? normalized(name);
}

interface MatchedRule {
	cashbackYield: CashbackYield | null;
	institutionId: string;
	replaces: boolean;
	rule: CashbackRule;
}

/** Rules each purchase earns; purchases without any are absent. */
async function matchPurchases(query: RawQuery, userId: string, purchases: CashbackSourceRow[]) {
	const matched = new Map<string, MatchedRule[]>();
	const eligible = purchases.filter(purchase => purchase.eligible);
	if (!eligible.length) return matched;
	const offers = await rulesByDate(query, userId, [...new Set(eligible.map(purchase => purchase.date))]);
	if (!offers.size) return matched;
	const storeIdentity = await storeIdentities(query, [
		...eligible.map(purchase => purchase.storeName),
		...[...offers.values()].flat().flatMap(offer => offer.rules.flatMap(rule => rule.stores)),
	]);
	for (const row of eligible) {
		const purchase: CashbackPurchase = {
			cardTier: row.cardTier,
			institutionId: row.institutionId,
			international: row.originalCurrency !== row.currency,
			paidWith: row.cardId ? "CARD" : "ACCOUNT",
			store: row.storeName?.trim() ? storeIdentity(row.storeName) : null,
			tags: row.tags ?? [],
		};
		const rules = (offers.get(row.date) ?? []).flatMap(offer =>
			matchCashbackRules(
				offer.rules.map(rule => ({ ...rule, stores: rule.stores.map(storeIdentity) })),
				offer.institutionId,
				purchase,
			).map(rule => ({
				cashbackYield: offer.cashbackYield,
				institutionId: offer.institutionId,
				// Cashback rules compete only among themselves; the card's points reward is independent.
				replaces: false,
				rule,
			})),
		);
		if (rules.length) matched.set(row.id, rules);
	}
	return matched;
}

export async function insertReward(
	query: RawQuery,
	source: CashbackSource,
	row: CashbackSourceRow,
	input: {
		cashbackYield?: CashbackYield | null;
		destination: { accountId: string; assetCode: string; networkId: string | null };
		estimatedDays: number | null;
		institutionId: string | null;
		international?: boolean;
		name: string;
		rate: number;
		replacesCardCashback?: boolean;
		ruleId: string | null;
	},
) {
	const { column, id } = sourceKey(source);
	const sourceAmount = rewardPrincipal(Number(row.total), input.rate);
	const amount = await rewardAmount(sourceAmount, row.currency, input.destination, row.date);
	const [reward] = await query<CashbackRewardRow>(
		`INSERT INTO "CashbackReward" ("id","userId","${column}","institutionId","ruleId","name","rate","baseAmount","baseCurrency","purchaseDate","sourceAmount","amount","assetCode","destinationAccountId","networkId","estimatedDate","replacesCardCashback","autoCredit","international","yieldPeriod","yieldFixedRate")
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12,$13,$14,$15,$16::date,$17,$18,$19,$20::"CashbackYieldPeriod",$21) RETURNING ${rewardColumns}`,
		[
			crypto.randomUUID(),
			row.userId,
			id,
			input.institutionId,
			input.ruleId,
			input.name,
			input.rate,
			row.total,
			row.currency,
			row.date,
			sourceAmount,
			amount,
			input.destination.assetCode,
			input.destination.accountId,
			input.destination.networkId,
			input.estimatedDays === null ? null : addDays(row.date, input.estimatedDays),
			input.replacesCardCashback ?? false,
			input.estimatedDays === null,
			input.international ?? false,
			input.cashbackYield?.period ?? null,
			input.cashbackYield?.fixedRate ?? null,
		],
	);
	return reward!;
}

/** Keeps a reward at its original rate while following the purchase's total and date. */
async function followPurchase(query: RawQuery, reward: CashbackRewardRow, row: CashbackSourceRow) {
	const sameTotal =
		toCents(reward.baseAmount, reward.baseCurrency) === toCents(row.total, row.currency) &&
		reward.baseCurrency === row.currency;
	const sameDate = reward.purchaseDate === row.date;
	if (sameTotal && sameDate && reward.amount !== null) return reward;
	const sourceAmount = rewardPrincipal(Number(row.total), Number(reward.rate));
	const amount = await rewardAmount(sourceAmount, row.currency, reward, row.date);
	const [updated] = await query<CashbackRewardRow>(
		`UPDATE "CashbackReward" SET "baseAmount"=$2,"baseCurrency"=$3,"purchaseDate"=$4::date,"sourceAmount"=$5,"amount"=$6,"estimatedDate"="estimatedDate"+($4::date-"purchaseDate"),"updatedAt"=now() WHERE "id"=$1 RETURNING ${rewardColumns}`,
		[reward.id, row.total, row.currency, row.date, sourceAmount, amount],
	);
	if (amount !== null) await moveAutomaticCredit(query, updated!, { amount, date: row.date });
	return updated!;
}

/** The card's own cashback gives way to a competing rule, and comes back when no rule replaces it anymore. */
async function settleCardCashback(
	query: RawQuery,
	purchaseId: string,
	row: CashbackSourceRow,
	replaced: boolean,
	wasReplaced: boolean,
) {
	if (!replaced && !wasReplaced) return;
	const snapshot = replaced
		? {}
		: await rewardSnapshot({ id: row.cardId! }, Number(row.total), row.currency, row.date, row.userId);
	const value = snapshot as Record<string, unknown>;
	await query(
		`UPDATE "CreditPurchaseRecord" SET "cashbackAccountId"=$2,"cashbackAmount"=$3,"cashbackCurrency"=$4,"cashbackYieldPeriod"=$5::"CashbackYieldPeriod","cashbackYieldReferenceRate"=$6,"cashbackYieldReferencePercentage"=$7 WHERE "id"=$1`,
		[
			purchaseId,
			value.cashbackAccountId ?? null,
			value.cashbackAmount ?? null,
			value.cashbackCurrency ?? null,
			value.cashbackYieldPeriod ?? null,
			value.cashbackYieldReferenceRate ?? null,
			value.cashbackYieldReferencePercentage ?? null,
		],
	);
}

const settledByPerson = (reward: CashbackRewardRow) =>
	reward.creditTransactionId !== null && reward.creditSource !== "AUTO";

async function reconcilePurchase(
	query: RawQuery,
	source: CashbackSource,
	row: CashbackSourceRow,
	stored: CashbackRewardRow[],
	/** Rules to apply, or null to keep the ones already chosen. */
	matched: MatchedRule[] | null,
) {
	const { column, id } = sourceKey(source);
	let rewards = stored;
	const wasReplaced = rewards.some(reward => reward.replacesCardCashback);
	if (matched) {
		const wanted = new Set(matched.map(item => item.rule.id));
		// Cashback that was confirmed is history; the rest follows the rules of the corrected purchase.
		for (const reward of rewards)
			if (reward.ruleId && !wanted.has(reward.ruleId) && !settledByPerson(reward))
				await deleteReward(query, reward);
		rewards = rewards.filter(
			reward => !reward.ruleId || wanted.has(reward.ruleId) || settledByPerson(reward),
		);
		const international = row.originalCurrency !== row.currency;
		for (const { cashbackYield, institutionId, replaces, rule } of matched) {
			const rate = cashbackRuleRate(rule, international);
			const existing = rewards.find(reward => reward.ruleId === rule.id);
			if (existing) {
				// Editing the purchase currency switches the national/international rate; the rest of the snapshot stays.
				if (existing.international !== international && !settledByPerson(existing)) {
					const [updated] = await query<CashbackRewardRow>(
						`UPDATE "CashbackReward" SET "international"=$2,"rate"=$3,"updatedAt"=now() WHERE "id"=$1 RETURNING ${rewardColumns}`,
						[existing.id, international, rate],
					);
					Object.assign(existing, updated);
				}
				continue;
			}
			try {
				const destination = await ruleDestination(query, {
					assetCode: rule.assetCode ?? null,
					institutionId,
					networkId: rule.networkId ?? null,
					purchaseCurrency: row.currency,
					restrictedStore: rule.restrictedStore ?? null,
					type: rule.destinationType,
					userId: row.userId,
				});
				rewards.push(
					await insertReward(query, source, row, {
						cashbackYield,
						destination,
						estimatedDays: rule.estimatedDays,
						institutionId,
						international,
						name: rule.name,
						rate,
						replacesCardCashback: replaces,
						ruleId: rule.id,
					}),
				);
			} catch (error) {
				// A rule that no longer resolves (its network was rejected, for example) never blocks the purchase.
				if (!(error instanceof HttpException)) throw error;
				console.warn(`Cashback rule ${rule.id} skipped: ${error.message}`);
			}
		}
	}
	if (row.cardId)
		await settleCardCashback(
			query,
			id,
			row,
			rewards.some(reward => reward.replacesCardCashback),
			wasReplaced,
		);
	const refunds = await loadRefunds(query, column === "creditPurchaseId" ? id : null);
	for (const current of rewards) {
		const reward = await followPurchase(query, current, row);
		if (
			reward.autoCredit &&
			!reward.creditTransactionId &&
			!reward.cancelledAt &&
			reward.amount !== null
		) {
			if (!isPositive(reward.amount, reward.assetCode)) continue;
			reward.creditTransactionId = await creditReward(
				query,
				reward,
				{ amount: reward.amount, date: row.date, source: "AUTO" },
				[],
			);
		}
		await syncReversals(query, reward, refunds, toCents(row.total, row.currency));
	}
}

/** Costs a fixed number of queries for any number of purchases that neither have nor earn a reward. */
async function reconcilePurchases(
	query: RawQuery,
	userId: string,
	column: "creditPurchaseId" | "transactionId",
	changes: Map<string, boolean>,
) {
	if (!changes.size) return;
	const ids = [...changes.keys()];
	const rewards = Map.groupBy(
		await query<CashbackRewardRow>(
			`SELECT ${rewardColumns} FROM "CashbackReward" WHERE "${column}"=ANY($1::varchar[]) ORDER BY "createdAt","id" FOR UPDATE`,
			[ids],
		),
		reward => reward[column]!,
	);
	const relevant = ids.filter(id => changes.get(id) || rewards.has(id));
	if (!relevant.length) return;
	const rows = await query<CashbackSourceRow>(sourceSql[column], [relevant]);
	const matched = await matchPurchases(
		query,
		userId,
		rows.filter(row => changes.get(row.id)),
	);
	for (const row of rows) {
		const stored = rewards.get(row.id) ?? [];
		if (!stored.length && !matched.has(row.id)) continue;
		await reconcilePurchase(
			query,
			column === "creditPurchaseId" ? { creditPurchaseId: row.id } : { transactionId: row.id },
			row,
			stored,
			changes.get(row.id) ? (matched.get(row.id) ?? []) : null,
		);
	}
}

/**
 * Removes the rewards of deleted purchases together with what they booked. The purchase may be deleted by many
 * paths, so its foreign key only clears the reference and this sweep (also run by the worker) finishes the job.
 */
export async function sweepOrphanRewards(query: RawQuery, userId?: string) {
	const orphans = await query<CashbackRewardRow>(
		`SELECT ${rewardColumns} FROM "CashbackReward" WHERE "creditPurchaseId" IS NULL AND "transactionId" IS NULL AND ($1::text IS NULL OR "userId"=$1) FOR UPDATE SKIP LOCKED`,
		[userId ?? null],
	);
	for (const reward of orphans) await deleteReward(query, reward);
	return orphans.length;
}

/**
 * Brings the cashback of the changed purchases up to date. The rewards live in accounts of the purchase's owner,
 * which someone editing through a share may not write: then the worker does it as the system.
 */
export async function refreshCashback(
	query: RawQuery,
	userId: string,
	changes: readonly ChangedSource[],
	deleted = false,
) {
	if (!changes.length && !deleted) return;
	const [{ caller }] = await query<{ caller: string | null }>(
		`SELECT nullif(current_setting('zaimu.request_user',true),'') AS "caller"`,
	);
	if (caller && caller !== userId) {
		// Orphans need no entry: the worker sweeps them.
		const queued = changes.map(({ rematch, source }) => ({
			...source,
			id: crypto.randomUUID(),
			rematch,
		}));
		await query(
			`INSERT INTO "CashbackRefresh" ("id","userId","creditPurchaseId","transactionId","rematch","environment")
			 SELECT "id",$2,"creditPurchaseId","transactionId","rematch",$3 FROM jsonb_to_recordset($1::jsonb) AS queued("id" varchar,"creditPurchaseId" varchar,"transactionId" varchar,"rematch" boolean)`,
			[JSON.stringify(queued), userId, serviceNamespace()],
		);
		return;
	}
	const byColumn = {
		creditPurchaseId: new Map<string, boolean>(),
		transactionId: new Map<string, boolean>(),
	};
	for (const { rematch, source } of changes) {
		const { column, id } = sourceKey(source);
		byColumn[column].set(id, rematch || (byColumn[column].get(id) ?? false));
	}
	await reconcilePurchases(query, userId, "creditPurchaseId", byColumn.creditPurchaseId);
	await reconcilePurchases(query, userId, "transactionId", byColumn.transactionId);
	if (deleted) await sweepOrphanRewards(query, userId);
}
