import { decimalToUnits } from "@zaimu/finance/asset-amount";
import { cashbackReversals } from "@zaimu/finance/cashback-rules";
import { currencyScale } from "@zaimu/finance/money";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { replaceEntityTags, tagEntityType } from "~/modules/tags/application/tag-assignments";
import type { CashbackCreditSource, CashbackRefund, CashbackRewardRow, RawQuery } from "./cashback-types";

export const toCents = (amount: string, currency: string) =>
	Math.round(Number(amount) * currencyScale(currency));
export const isPositive = (amount: string, assetCode: string) => decimalToUnits(amount, assetCode) > 0n;

const replayYields = (accountId: string, date: string, cause: string) =>
	enqueueAccountYieldRecalculation(
		accountId,
		new Date(`${date}T00:00:00Z`),
		`${cause}:${crypto.randomUUID()}`,
	);

async function insertMovement(
	query: RawQuery,
	reward: CashbackRewardRow,
	movement: { amount: string; date: string; description: string; type: "EXPENSE" | "INCOME" },
) {
	const id = crypto.randomUUID();
	const income = movement.type === "INCOME";
	await query(
		`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","exchangeRate","currency","bookingCurrency","date","description",
		 "originFinancialAccountId","originNetworkId","destinationFinancialAccountId","destinationNetworkId","destinationAmount","destinationCurrency")
		 VALUES ($1,$2,$3::"TransactionType",$4,$4,1,$5,$5,$6::date,$7,$8,$9,$10,$11,$12,$13)`,
		[
			id,
			reward.userId,
			movement.type,
			movement.amount,
			reward.assetCode,
			movement.date,
			movement.description.slice(0, 1000),
			income ? null : reward.destinationAccountId,
			income ? null : reward.networkId,
			income ? reward.destinationAccountId : null,
			income ? reward.networkId : null,
			income ? movement.amount : null,
			income ? reward.assetCode : null,
		],
	);
	await replayYields(reward.destinationAccountId, movement.date, `cashback:${id}`);
	return id;
}

/** Moves a transaction this module created; a changed date replays yields from the earlier one. */
async function updateMovement(
	query: RawQuery,
	reward: CashbackRewardRow,
	id: string,
	next: { amount: string; date: string },
) {
	const [current] = await query<{ amount: string; date: string }>(
		`SELECT "amount"::text AS "amount",to_char("date",'YYYY-MM-DD') AS "date" FROM "Transaction" WHERE "id"=$1`,
		[id],
	);
	if (!current) return;
	if (
		current.date === next.date &&
		decimalToUnits(current.amount, reward.assetCode) === decimalToUnits(next.amount, reward.assetCode)
	)
		return;
	await query(
		`UPDATE "Transaction" SET "amount"=$2,"originalAmount"=$2,"destinationAmount"=CASE WHEN "destinationFinancialAccountId" IS NULL THEN NULL ELSE $2::numeric END,"date"=$3::date,"updatedAt"=now() WHERE "id"=$1`,
		[id, next.amount, next.date],
	);
	const [earliest] = [current.date, next.date].toSorted();
	await replayYields(reward.destinationAccountId, earliest!, `cashback:${id}`);
}

async function deleteMovements(query: RawQuery, reward: CashbackRewardRow, ids: string[]) {
	if (!ids.length) return;
	const deleted = await query<{ date: string }>(
		`DELETE FROM "Transaction" WHERE "id"=ANY($1::varchar[]) RETURNING to_char("date",'YYYY-MM-DD') AS "date"`,
		[ids],
	);
	await replaceEntityTags({
		entityIds: ids,
		entityType: tagEntityType.transaction,
		tags: [],
		userId: reward.userId,
	});
	const [first] = deleted.map(row => row.date).toSorted();
	if (first) await replayYields(reward.destinationAccountId, first, "cashback-deleted");
}

/** Books the reward as an income of its account. Refunds that already happened reduced the amount beforehand. */
export async function creditReward(
	query: RawQuery,
	reward: CashbackRewardRow,
	credit: { amount: string; date: string; source: CashbackCreditSource; transactionId?: string },
	refunds: readonly CashbackRefund[],
) {
	const transactionId =
		credit.transactionId ??
		(await insertMovement(query, reward, {
			amount: credit.amount,
			date: credit.date,
			description: `Cashback - ${reward.name}`,
			type: "INCOME",
		}));
	await query(
		`UPDATE "CashbackReward" SET "creditTransactionId"=$2,"creditSource"=$3,"autoCredit"=false,"cancelledAt"=NULL,"updatedAt"=now() WHERE "id"=$1`,
		[reward.id, transactionId, credit.source],
	);
	for (const refund of refunds)
		await query(
			`INSERT INTO "CashbackRewardReversal" ("id","rewardId","refundId","absorbed") VALUES ($1,$2,$3,true) ON CONFLICT ("rewardId","refundId") DO NOTHING`,
			[crypto.randomUUID(), reward.id, refund.id],
		);
	return transactionId;
}

/** The credit of a confirmed reward follows a corrected purchase, unless its value came from the user or the bank. */
export async function moveAutomaticCredit(
	query: RawQuery,
	reward: CashbackRewardRow,
	next: { amount: string; date: string },
) {
	if (reward.creditTransactionId && reward.creditSource === "AUTO")
		await updateMovement(query, reward, reward.creditTransactionId, next);
}

/**
 * Makes the reversals of a confirmed reward match the refunds of its purchase. A reversal the user deleted
 * (its row stays without a transaction) is never booked again.
 */
export async function syncReversals(
	query: RawQuery,
	reward: CashbackRewardRow,
	refunds: readonly CashbackRefund[],
	purchaseCents: number,
) {
	if (!reward.creditTransactionId) return;
	const rows = await query<{
		absorbed: boolean;
		id: string;
		refundId: string;
		transactionId: string | null;
	}>(
		`SELECT "id","refundId","absorbed","transactionId" FROM "CashbackRewardReversal" WHERE "rewardId"=$1`,
		[reward.id],
	);
	if (!rows.length && !refunds.length) return;
	const known = new Map(rows.map(row => [row.refundId, row]));
	const gone = rows.filter(row => !refunds.some(refund => refund.id === row.refundId));
	await deleteMovements(
		query,
		reward,
		gone.flatMap(row => (row.transactionId ? [row.transactionId] : [])),
	);
	if (gone.length)
		await query(`DELETE FROM "CashbackRewardReversal" WHERE "id"=ANY($1::varchar[])`, [
			gone.map(row => row.id),
		]);
	const [credit] = await query<{ amount: string }>(
		`SELECT COALESCE("destinationAmount","amount")::text AS "amount" FROM "Transaction" WHERE "id"=$1`,
		[reward.creditTransactionId],
	);
	if (!credit) return;
	const cents = (refund: CashbackRefund) => toCents(refund.amount, reward.baseCurrency);
	const absorbed = refunds.filter(refund => known.get(refund.id)?.absorbed);
	const active = refunds.filter(refund => !known.get(refund.id)?.absorbed);
	const amounts = cashbackReversals(
		credit.amount,
		reward.assetCode,
		purchaseCents - absorbed.reduce((total, refund) => total + cents(refund), 0),
		active.map(cents),
	);
	for (const [index, refund] of active.entries()) {
		const amount = amounts[index]!;
		const row = known.get(refund.id);
		if (row?.transactionId) {
			if (isPositive(amount, reward.assetCode))
				await updateMovement(query, reward, row.transactionId, { amount, date: refund.date });
			else {
				await deleteMovements(query, reward, [row.transactionId]);
				await query(`DELETE FROM "CashbackRewardReversal" WHERE "id"=$1`, [row.id]);
			}
		} else if (!row && isPositive(amount, reward.assetCode)) {
			const transactionId = await insertMovement(query, reward, {
				amount,
				date: refund.date,
				description: `Estorno de cashback - ${reward.name}`,
				type: "EXPENSE",
			});
			await query(
				`INSERT INTO "CashbackRewardReversal" ("id","rewardId","refundId","transactionId") VALUES ($1,$2,$3,$4)`,
				[crypto.randomUUID(), reward.id, refund.id, transactionId],
			);
		}
	}
}

/** Undoes what the reward booked. A linked deposit exists on its own, so it only loses the link. */
export async function removeCredit(query: RawQuery, reward: CashbackRewardRow) {
	const reversals = await query<{ transactionId: string }>(
		`SELECT "transactionId" FROM "CashbackRewardReversal" WHERE "rewardId"=$1 AND "transactionId" IS NOT NULL`,
		[reward.id],
	);
	await deleteMovements(query, reward, [
		...reversals.map(row => row.transactionId),
		...(reward.creditTransactionId && reward.creditSource !== "LINKED"
			? [reward.creditTransactionId]
			: []),
	]);
	await query(`DELETE FROM "CashbackRewardReversal" WHERE "rewardId"=$1`, [reward.id]);
}

export async function deleteReward(query: RawQuery, reward: CashbackRewardRow) {
	await removeCredit(query, reward);
	await query(`DELETE FROM "CashbackReward" WHERE "id"=$1`, [reward.id]);
}
