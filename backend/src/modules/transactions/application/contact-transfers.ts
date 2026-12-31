import { assertBalanceAccountOwnership } from "~/modules/auth";
import { refreshAppliedSnapshots } from "~/modules/bank-sync/application/review-tracking";
import { financialAccountCurrency } from "~/modules/currencies/application/financial-money";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { refreshCashback } from "~/modules/rewards/application/reconcile-cashback";
import { isAcceptedContact } from "~/modules/sharing/application/contacts";
import {
	getTagsByEntity,
	replaceEntityTags,
	tagEntityType,
} from "~/modules/tags/application/tag-assignments";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { type AccountSide, sideOfAmount, transferPrincipal } from "../domain/contact-link";

/**
 * A transfer with an associated person: whoever registers it keeps a one-sided TRANSFER on their own account, and the
 * other person gets a linked row without an account (`awaitingAccountSide`) until they choose one or their bank sync
 * recognizes the movement. The rows never carry each other's account ids: neither person learns the other's accounts.
 */

const columnOf = {
	DESTINATION: "destinationFinancialAccountId",
	ORIGIN: "originFinancialAccountId",
} as const;
const typeOf = { DESTINATION: "INCOME", ORIGIN: "EXPENSE" } as const;

export async function requireContact(userId: string, personId: string) {
	if (!(await isAcceptedContact(userId, personId)))
		throw new HttpException(
			"Adicione esta pessoa aos conhecidos antes de registrar transferências com ela",
			403,
		);
}

/** Creates the other person's row for `row`, whose owner registered the transfer with their own side filled. */
export async function createAwaitingRow(
	row: {
		amount: unknown;
		bookingCurrency: string;
		currency?: string | null;
		date: Date | string;
		description?: string | null;
		id: string;
		originalAmount?: unknown;
		time?: string | null;
		userId: string;
	},
	personId: string,
	ownSide: AccountSide,
	id: string = crypto.randomUUID(),
) {
	const principal = transferPrincipal(row);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","currency","bookingCurrency","date","time","description","counterpartTransactionId","counterpartUserId","linkedByUserId","awaitingAccountSide")
		VALUES ($1,$2,'TRANSFER',$3,$3,$4,$4,$5::date,$6::time,$7,$8,$9,$9,$10)`,
		[
			id,
			personId,
			principal,
			row.bookingCurrency,
			typeof row.date === "string" ? row.date.slice(0, 10) : row.date.toISOString().slice(0, 10),
			row.time ?? null,
			row.description ?? null,
			row.id,
			row.userId,
			ownSide === "ORIGIN" ? "DESTINATION" : "ORIGIN",
		],
	);
	return id;
}

/**
 * Entries no other record depends on (debts, loans, cashback, recurrences, invoices, separated history): turning them
 * into a transfer loses nothing.
 */
export const independentEntrySql = (
	alias: string,
) => `${alias}."paymentCreditCardId" IS NULL AND ${alias}."recurrenceId" IS NULL AND ${alias}."counterpartTransactionId" IS NULL
	AND NOT EXISTS (SELECT 1 FROM "DebtTransactionLink" link WHERE link."transactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "DebtSplit" split WHERE split."transactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "LoanPayment" payment WHERE payment."transactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "Loan" loan WHERE loan."userId"=${alias}."userId" AND loan."contractBook"->>'disbursementTransactionId'=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "CashbackReward" reward WHERE reward."transactionId"=${alias}."id" OR reward."creditTransactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "CashbackRewardReversal" reversal WHERE reversal."transactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "RecurrenceOccurrence" occurrence WHERE occurrence."transactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "TransactionImportItem" item WHERE item."reconciledTransactionId"=${alias}."id")
	AND NOT EXISTS (SELECT 1 FROM "DetachedFinancialRecord" detached WHERE detached."entityType"='Transaction' AND detached."entityId"=${alias}."id")`;

/**
 * Entries of the owner that may be this same movement, already recorded before the transfer arrived. Entries other
 * records depend on are left out: absorbing them would lose that.
 */
const candidateSql = `entry."userId"=awaiting."userId" AND entry."amount"=awaiting."amount" AND entry."bookingCurrency"=awaiting."bookingCurrency"
	AND entry."date" BETWEEN awaiting."date"-1 AND awaiting."date"+1
	AND entry."type"::text=CASE awaiting."awaitingAccountSide" WHEN 'ORIGIN' THEN 'EXPENSE' ELSE 'INCOME' END
	AND CASE awaiting."awaitingAccountSide" WHEN 'ORIGIN' THEN entry."originFinancialAccountId" ELSE entry."destinationFinancialAccountId" END IS NOT NULL
	AND ${independentEntrySql("entry")}`;

interface AwaitingTransferRow extends Record<string, unknown> {
	amount: string;
	candidates: {
		accountId: string;
		accountName: string | null;
		date: string;
		description: string | null;
		id: string;
	}[];
	currency: string;
	date: string;
	description: string | null;
	id: string;
	personImage: string | null;
	personName: string | null;
	side: AccountSide;
	time: string | null;
}

/** Transfers other people registered with the user that still have no account, oldest first. */
export async function listAwaitingTransfers(userId: string) {
	return queryRaw<AwaitingTransferRow>(
		`SELECT awaiting."id",awaiting."amount"::float8::text AS "amount",awaiting."bookingCurrency" AS "currency",awaiting."date"::text AS "date",
			to_char(awaiting."time",'HH24:MI') AS "time",awaiting."description",awaiting."awaitingAccountSide" AS "side",
			COALESCE(CASE WHEN contact_link."requesterId"=awaiting."userId" THEN contact_link."requesterAlias" ELSE contact_link."recipientAlias" END,person."name") AS "personName",person."image" AS "personImage",
			COALESCE((SELECT json_agg(json_build_object('id',entry."id",'date',entry."date"::text,'description',COALESCE(entry."description",entry."storeName"),
				'accountId',account."id",'accountName',COALESCE(account."name",account."institutionAlias",institution."name")) ORDER BY abs(entry."date"-awaiting."date"),entry."createdAt")
				FROM "Transaction" entry
				JOIN "FinancialAccount" account ON account."id"=CASE awaiting."awaitingAccountSide" WHEN 'ORIGIN' THEN entry."originFinancialAccountId" ELSE entry."destinationFinancialAccountId" END
				LEFT JOIN "FinancialInstitution" institution ON institution."id"=account."institutionId"
				WHERE ${candidateSql}),'[]'::json) AS "candidates"
		FROM "Transaction" awaiting
		LEFT JOIN "user" person ON person."id"=awaiting."counterpartUserId"
		LEFT JOIN "Contact" contact_link ON (contact_link."requesterId"=awaiting."userId" AND contact_link."recipientId"=awaiting."counterpartUserId") OR (contact_link."requesterId"=awaiting."counterpartUserId" AND contact_link."recipientId"=awaiting."userId")
		WHERE awaiting."userId"=$1 AND awaiting."awaitingAccountSide" IS NOT NULL
		ORDER BY awaiting."date",awaiting."createdAt",awaiting."id"`,
		[userId],
	);
}

async function requireAwaiting(userId: string, id: string) {
	const [row] = await queryRaw<{ currency: string; date: string; side: AccountSide }>(
		`SELECT "awaitingAccountSide" AS "side","bookingCurrency" AS "currency","date"::text AS "date" FROM "Transaction"
		WHERE "id"=$1 AND "userId"=$2 AND "awaitingAccountSide" IS NOT NULL FOR UPDATE`,
		[id, userId],
	);
	if (!row) throw new HttpException("Esta transferência não aguarda uma conta", 404);
	return row;
}

const requestRecalculation = (accountId: string, date: string, id: string) =>
	enqueueAccountYieldRecalculation(accountId, new Date(`${date}T00:00:00Z`), `contact-transfer:${id}`);

/** The user says which of their own accounts the money left or entered. */
export async function assignAwaitingTransfer(userId: string, id: string, accountId: string) {
	return withRawTransaction(async () => {
		const awaiting = await requireAwaiting(userId, id);
		const [account] = await queryRaw<{ userId: string }>(
			`SELECT "userId" FROM "FinancialAccount" WHERE "id"=$1`,
			[accountId],
		);
		if (account?.userId !== userId) throw new HttpException("Conta financeira não encontrada", 404);
		await assertBalanceAccountOwnership(accountId, userId);
		await financialAccountCurrency(accountId, awaiting.currency);
		await queryRaw(
			`UPDATE "Transaction" SET "${columnOf[awaiting.side]}"=$2,"awaitingAccountSide"=NULL,"updatedAt"=now() WHERE "id"=$1`,
			[id, accountId],
		);
		await requestRecalculation(accountId, awaiting.date, id);
	});
}

/**
 * The movement was already recorded: the awaiting row absorbs that entry (account, date, description, tags and bank
 * identities) and the entry goes away, so the registering person's row keeps pointing at the same transfer.
 */
export async function mergeAwaitingTransfer(userId: string, id: string, entryId: string) {
	return withRawTransaction(async () => {
		const awaiting = await requireAwaiting(userId, id);
		const [entry] = await queryRaw<{ accountId: string; date: string }>(
			`SELECT entry."date"::text AS "date",entry."${columnOf[awaiting.side]}" AS "accountId"
			FROM "Transaction" entry JOIN "Transaction" awaiting ON awaiting."id"=$1
			WHERE entry."id"=$2 AND entry."type"::text='${typeOf[awaiting.side]}' AND ${candidateSql} FOR UPDATE OF entry`,
			[id, entryId],
		);
		if (!entry) throw new HttpException("Este lançamento não corresponde à transferência", 409);
		const tags = await getTagsByEntity(tagEntityType.transaction, [id, entryId]);
		await queryRaw(
			`UPDATE "Transaction" awaiting SET "${columnOf[awaiting.side]}"=entry."${columnOf[awaiting.side]}","awaitingAccountSide"=NULL,
				"date"=entry."date","time"=COALESCE(entry."time",awaiting."time"),"description"=COALESCE(entry."description",awaiting."description"),
				"isHidden"=entry."isHidden","fees"=entry."fees","originalAmount"=entry."originalAmount","currency"=entry."currency","exchangeRate"=entry."exchangeRate","updatedAt"=now()
			FROM "Transaction" entry WHERE awaiting."id"=$1 AND entry."id"=$2`,
			[id, entryId],
		);
		await queryRaw(
			`UPDATE "TransactionExternalReference" SET "transactionId"=$1 WHERE "transactionId"=$2`,
			[id, entryId],
		);
		await queryRaw(
			`UPDATE "BankSyncRecord" SET "localId"=$1 WHERE "userId"=$3 AND "localId"=$2 AND "localKind"='TRANSACTION'`,
			[id, entryId, userId],
		);
		for (const [entityId, values] of [
			[entryId, []],
			[id, [...(tags.get(id) ?? []), ...(tags.get(entryId) ?? [])]],
		] as const)
			await replaceEntityTags({
				entityIds: [entityId],
				entityType: tagEntityType.transaction,
				tags: values,
				userId,
			});
		await queryRaw(`DELETE FROM "Transaction" WHERE "id"=$1`, [entryId]);
		await withRawTransaction(query => refreshCashback(query, userId, [], true));
		await refreshAppliedSnapshots(userId, id);
		await requestRecalculation(entry.accountId, entry.date, id);
	});
}

/**
 * Bank sync found a movement no entry of the account explains: when exactly one awaiting transfer has its day, value,
 * currency and direction, that transfer happened on this account. Ambiguity is left to the user.
 */
export async function claimAwaitingTransfer(
	userId: string,
	accountId: string,
	movement: { amount: number; currency: string; date: string },
) {
	const side = sideOfAmount(movement.amount);
	const matches = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "Transaction" WHERE "userId"=$1 AND "awaitingAccountSide"=$2 AND "date"=$3::date AND "amount"=$4::numeric AND "bookingCurrency"=$5
		ORDER BY "id" LIMIT 2 FOR UPDATE`,
		[userId, side, movement.date, String(Math.abs(movement.amount)), movement.currency],
	);
	if (matches.length !== 1) return null;
	const { id } = matches[0]!;
	await queryRaw(
		`UPDATE "Transaction" SET "${columnOf[side]}"=$2,"awaitingAccountSide"=NULL,"updatedAt"=now() WHERE "id"=$1`,
		[id, accountId],
	);
	return id;
}
