import { decimalToUnits } from "@zaimu/finance/asset-amount";
import { remainingCashback } from "@zaimu/finance/cashback-rules";
import { userFinancialDate } from "~/shared/application/financial-date";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { creditReward, isPositive, removeCredit, syncReversals, toCents } from "./cashback-credits";
import { type CashbackRewardRow, type CashbackSource, type RawQuery, rewardColumns } from "./cashback-types";
import { insertReward, loadCashbackSource, loadRefunds } from "./reconcile-cashback";
import { chosenDestination } from "./reward-destination";

export interface CashbackProgramInput {
	accountId: string;
	assetCode?: string | null;
	/** Days until it is expected; null credits it now. */
	estimatedDays: number | null;
	name?: string | null;
	networkId?: string | null;
	rate: number;
}

const remaining = (reward: CashbackRewardRow, refunds: { amount: string }[]) =>
	reward.amount === null
		? null
		: remainingCashback(
				reward.amount,
				reward.assetCode,
				toCents(reward.baseAmount, reward.baseCurrency),
				refunds.map(refund => toCents(refund.amount, reward.baseCurrency)),
			);

/** Cashback of a program outside the institution's rules (Méliuz, for example), informed with the purchase. */
export async function addCashbackPrograms(
	query: RawQuery,
	userId: string,
	source: CashbackSource,
	programs: readonly CashbackProgramInput[] | undefined,
) {
	const ids: string[] = [];
	if (!programs?.length) return ids;
	const row = await loadCashbackSource(query, source);
	if (!row || row.userId !== userId) throw new HttpException("Compra não encontrada", 404);
	if ("transactionId" in source) {
		const [kind] = await query<{ isPurchase: boolean }>(
			`SELECT ("type"='EXPENSE' AND "paymentCreditCardId" IS NULL) AS "isPurchase" FROM "Transaction" WHERE "id"=$1`,
			[source.transactionId],
		);
		if (!kind?.isPurchase) throw new HttpException("Apenas compras podem render cashback", 400);
	}
	for (const program of programs) {
		if (!Number.isFinite(program.rate) || program.rate <= 0 || program.rate > 100)
			throw new HttpException("O cashback deve ser maior que zero e até 100%", 400);
		const destination = await chosenDestination(query, userId, program);
		const [account] = await query<{ institutionId: string | null; name: string | null }>(
			`SELECT a."institutionId",COALESCE(i."name",a."name") AS "name" FROM "FinancialAccount" a LEFT JOIN "FinancialInstitution" i ON i."id"=a."institutionId" WHERE a."id"=$1`,
			[destination.accountId],
		);
		const reward = await insertReward(query, source, row, {
			destination,
			estimatedDays: program.estimatedDays,
			institutionId: account?.institutionId ?? null,
			name: (program.name?.trim() || account?.name || "Programa").slice(0, 100),
			rate: program.rate,
			ruleId: null,
		});
		ids.push(reward.id);
		if (!reward.autoCredit || reward.amount === null || !isPositive(reward.amount, reward.assetCode))
			continue;
		reward.creditTransactionId = await creditReward(
			query,
			reward,
			{ amount: reward.amount, date: row.date, source: "AUTO" },
			[],
		);
		await syncReversals(
			query,
			reward,
			await loadRefunds(query, reward.creditPurchaseId),
			toCents(row.total, row.currency),
		);
	}
	return ids;
}

async function lockReward(query: RawQuery, userId: string, id: string) {
	const [reward] = await query<CashbackRewardRow>(
		`SELECT ${rewardColumns} FROM "CashbackReward" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE`,
		[id, userId],
	);
	if (!reward) throw new HttpException("Cashback não encontrado", 404);
	return reward;
}

async function lockPending(query: RawQuery, userId: string, id: string) {
	const reward = await lockReward(query, userId, id);
	if (reward.creditTransactionId) throw new HttpException("Este cashback já foi confirmado", 409);
	return reward;
}

const clearReminder = (query: RawQuery, reward: CashbackRewardRow) =>
	query(
		`DELETE FROM "AppNotification" WHERE "userId"=$1 AND "type"='CASHBACK_DUE' AND "payload"->>'rewardId'=$2`,
		[reward.userId, reward.id],
	);

/** Turns the draft into a real entry, with what was actually received or by linking a deposit already recorded. */
export function confirmCashback(
	userId: string,
	id: string,
	input: { amount?: string; date?: string; transactionId?: string },
) {
	return withRawTransaction(async query => {
		const reward = await lockPending(query, userId, id);
		if (reward.cancelledAt) throw new HttpException("Reative o cashback antes de confirmar", 409);
		const refunds = await loadRefunds(query, reward.creditPurchaseId);
		if (input.transactionId) {
			const [deposit] = await query<{ id: string }>(
				`SELECT t."id" FROM "Transaction" t WHERE t."id"=$1 AND t."userId"=$2 AND t."type"='INCOME' AND t."destinationFinancialAccountId"=$3 AND COALESCE(t."destinationCurrency",t."bookingCurrency")=$4 AND t."destinationNetworkId" IS NOT DISTINCT FROM $5
				 AND NOT EXISTS(SELECT 1 FROM "CashbackReward" r WHERE r."creditTransactionId"=t."id") FOR UPDATE`,
				[
					input.transactionId,
					userId,
					reward.destinationAccountId,
					reward.assetCode,
					reward.networkId,
				],
			);
			if (!deposit)
				throw new HttpException("Escolha uma entrada da conta que recebe este cashback", 400);
			await creditReward(
				query,
				reward,
				{ amount: "0", date: reward.purchaseDate, source: "LINKED", transactionId: deposit.id },
				refunds,
			);
			await clearReminder(query, reward);
			return deposit.id;
		}
		const amount = input.amount ?? remaining(reward, refunds);
		if (amount === null) throw new HttpException("Informe a quantidade recebida", 400);
		let positive: boolean;
		try {
			positive = decimalToUnits(amount, reward.assetCode) > 0n;
		} catch (error) {
			if (error instanceof RangeError) throw new HttpException(error.message, 400);
			throw error;
		}
		if (!positive) throw new HttpException("O valor recebido deve ser maior que zero", 400);
		const date = input.date ?? (await userFinancialDate(userId));
		if (date < reward.purchaseDate)
			throw new HttpException("O cashback não pode cair antes da compra", 400);
		const transactionId = await creditReward(query, reward, { amount, date, source: "USER" }, refunds);
		await clearReminder(query, reward);
		return transactionId;
	});
}

/** The program denied it: the draft leaves the forecast and stays in the purchase's history. */
export function cancelCashback(userId: string, id: string) {
	return withRawTransaction(async query => {
		const reward = await lockPending(query, userId, id);
		await query(`UPDATE "CashbackReward" SET "cancelledAt"=now(),"updatedAt"=now() WHERE "id"=$1`, [id]);
		await clearReminder(query, reward);
	});
}

/** Back to a draft: undoes a confirmation or a cancellation made by mistake. */
export function reopenCashback(userId: string, id: string) {
	return withRawTransaction(async query => {
		const reward = await lockReward(query, userId, id);
		await removeCredit(query, reward);
		await query(
			`UPDATE "CashbackReward" SET "creditTransactionId"=NULL,"creditSource"=NULL,"cancelledAt"=NULL,"autoCredit"=false,"updatedAt"=now() WHERE "id"=$1`,
			[id],
		);
	});
}

/** Postponing asks again on the new date. */
export function postponeCashback(userId: string, id: string, estimatedDate: string) {
	return withRawTransaction(async query => {
		const reward = await lockPending(query, userId, id);
		if (estimatedDate < reward.purchaseDate)
			throw new HttpException("O cashback não pode cair antes da compra", 400);
		await query(
			`UPDATE "CashbackReward" SET "estimatedDate"=$2::date,"notifiedAt"=NULL,"updatedAt"=now() WHERE "id"=$1`,
			[id, estimatedDate],
		);
		await clearReminder(query, reward);
	});
}

/**
 * An imported deposit confirms the draft it pays: same account and asset, the expected amount and a single
 * candidate. Anything ambiguous stays for the user. An imported row that replaces an automatic credit makes it a
 * real deposit, which the purchase no longer rewrites or deletes.
 */
export async function confirmCashbackFromImport(query: RawQuery, transactionId: string) {
	const linked = await query(
		`UPDATE "CashbackReward" SET "creditSource"='LINKED',"updatedAt"=now() WHERE "creditTransactionId"=$1 RETURNING "id"`,
		[transactionId],
	);
	if (linked.length) return;
	const [deposit] = await query<{ amount: string; date: string }>(
		`SELECT COALESCE("destinationAmount","amount")::text AS "amount",to_char("date",'YYYY-MM-DD') AS "date" FROM "Transaction" WHERE "id"=$1 AND "type"='INCOME' AND "destinationFinancialAccountId" IS NOT NULL`,
		[transactionId],
	);
	if (!deposit) return;
	const drafts = await query<CashbackRewardRow>(
		`SELECT ${rewardColumns} FROM "CashbackReward" reward WHERE "creditTransactionId" IS NULL AND "cancelledAt" IS NULL AND "amount" IS NOT NULL AND "purchaseDate"<=$2::date
		 AND EXISTS(SELECT 1 FROM "Transaction" t WHERE t."id"=$1 AND t."userId"=reward."userId" AND t."destinationFinancialAccountId"=reward."destinationAccountId" AND COALESCE(t."destinationCurrency",t."bookingCurrency")=reward."assetCode" AND t."destinationNetworkId" IS NOT DISTINCT FROM reward."networkId") FOR UPDATE`,
		[transactionId, deposit.date],
	);
	const matches: { refunds: Awaited<ReturnType<typeof loadRefunds>>; reward: CashbackRewardRow }[] = [];
	for (const reward of drafts) {
		const refunds = await loadRefunds(query, reward.creditPurchaseId);
		if (
			decimalToUnits(remaining(reward, refunds)!, reward.assetCode) ===
			decimalToUnits(deposit.amount, reward.assetCode)
		)
			matches.push({ refunds, reward });
	}
	if (matches.length !== 1) return;
	const [{ refunds, reward }] = matches as [(typeof matches)[number]];
	await creditReward(query, reward, { ...deposit, source: "LINKED", transactionId }, refunds);
	await clearReminder(query, reward);
}

interface CashbackListRow extends CashbackRewardRow {
	purchaseDescription: string | null;
	receivedAmount: string | null;
	refunds: { amount: string }[] | null;
	storeName: string | null;
}

export type CashbackStatus = "CANCELLED" | "CONFIRMED" | "PENDING";

/** Drafts waiting for confirmation, or every reward of the given purchase. */
export async function listCashback(
	userId: string,
	filter: { creditPurchaseId?: string; transactionId?: string },
) {
	const rows = await queryRaw<CashbackListRow>(
		`SELECT reward.*,COALESCE(p."storeName",t."storeName") AS "storeName",COALESCE(p."description",t."description") AS "purchaseDescription",
		 (SELECT (COALESCE(c."destinationAmount",c."amount")-COALESCE((SELECT sum(x."amount") FROM "CashbackRewardReversal" v JOIN "Transaction" x ON x."id"=v."transactionId" WHERE v."rewardId"=reward."id"),0))::text FROM "Transaction" c WHERE c."id"=reward."creditTransactionId") AS "receivedAmount",
		 (SELECT json_agg(json_build_object('amount',r."amount"::text) ORDER BY r."creditDate",r."createdAt",r."id") FROM "CreditRefundRecord" r WHERE r."purchaseId"=reward."creditPurchaseId" AND r."deletedAt" IS NULL) AS "refunds"
		 FROM (SELECT ${rewardColumns} FROM "CashbackReward" WHERE "userId"=$1
		  AND ($2::text IS NULL OR "creditPurchaseId"=$2) AND ($3::text IS NULL OR "transactionId"=$3)
		  AND ($2::text IS NOT NULL OR $3::text IS NOT NULL OR ("creditTransactionId" IS NULL AND "cancelledAt" IS NULL AND ("creditPurchaseId" IS NOT NULL OR "transactionId" IS NOT NULL)))) reward
		 LEFT JOIN "CreditPurchaseRecord" p ON p."id"=reward."creditPurchaseId" LEFT JOIN "Transaction" t ON t."id"=reward."transactionId"
		 ORDER BY reward."estimatedDate" NULLS LAST,reward."purchaseDate",reward."id"`,
		[userId, filter.creditPurchaseId ?? null, filter.transactionId ?? null],
	);
	const bySource = Boolean(filter.creditPurchaseId || filter.transactionId);
	return rows
		.map(({ refunds, ...reward }) => {
			const expected = remaining(reward, refunds ?? []);
			const status: CashbackStatus = reward.creditTransactionId
				? "CONFIRMED"
				: reward.cancelledAt || (expected !== null && !isPositive(expected, reward.assetCode))
					? "CANCELLED"
					: "PENDING";
			return {
				assetCode: reward.assetCode,
				creditPurchaseId: reward.creditPurchaseId,
				creditTransactionId: reward.creditTransactionId,
				destinationAccountId: reward.destinationAccountId,
				estimatedDate: reward.estimatedDate,
				expectedAmount: expected,
				id: reward.id,
				name: reward.name,
				purchaseDate: reward.purchaseDate,
				purchaseDescription: reward.purchaseDescription,
				rate: Number(reward.rate),
				receivedAmount: reward.receivedAmount,
				sourceAmount: reward.sourceAmount,
				sourceCurrency: reward.baseCurrency,
				status,
				storeName: reward.storeName,
				transactionId: reward.transactionId,
			};
		})
		.filter(reward => bySource || reward.status === "PENDING");
}
