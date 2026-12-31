import { independentEntrySql } from "~/modules/transactions/application/contact-transfers";
import type { CacheNamespace } from "~/shared/infra/cache";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { queryRaw } from "~/shared/infra/sql";
import { refreshAppliedSnapshots } from "./review-tracking";

/**
 * The two sides of one Pix or bank transfer between associated people, each read from its own bank. Both banks must
 * name the other side's holder, so neither a coincidence of value and time nor a single bank's word pairs entries.
 */
interface MatchedPair extends Record<string, unknown> {
	incomingId: string;
	incomingRecordId: string;
	incomingUserId: string;
	outgoingId: string;
	outgoingRecordId: string;
	outgoingUserId: string;
}

/** Bank movements whose own holder and other side are both known, whatever became of them. */
const movementSql = (owners: string) => `SELECT DISTINCT r."id", r."userId", r."localId",
	r."counterpartyTaxIdHash" AS "party", c."holderTaxIdHash" AS "holder",
	(r."snapshot"->>'amount')::numeric AS "amount", r."snapshot"->>'currency' AS "currency",
	(r."snapshot"->>'date')::date AS "date", (r."snapshot"->>'time')::time AS "time",
	r."state"='APPLIED' AND r."localKind"='TRANSACTION' AS "applied"
	FROM "BankSyncRecord" r
	JOIN "BankSyncBinding" b ON b."remoteAccountId"=r."remoteAccountId"
	JOIN "BankSyncConnection" c ON c."id"=b."connectionId" AND c."userId"=r."userId"
	WHERE ${owners} AND r."counterpartyTaxIdHash" IS NOT NULL AND c."holderTaxIdHash" IS NOT NULL
	AND r."transferMatchedAt" IS NULL AND r."state"<>'DISCARDED' AND r."snapshot"->>'operation'='TRANSACTION'`;

const entrySql = (alias: string, type: "EXPENSE" | "INCOME") =>
	`${alias}."type"='${type}' AND ${alias}."${type === "EXPENSE" ? "originFinancialAccountId" : "destinationFinancialAccountId"}" IS NOT NULL AND ${independentEntrySql(alias)}`;

/**
 * Pairs of the user with accepted contacts (only `personId`, when given). A movement with two possible partners pairs
 * with none: twins still in review count, so they are never mistaken for each other.
 */
export async function findContactTransferPairs(userId: string, personId: string | null = null) {
	return queryRaw<MatchedPair>(
		`WITH person AS (
			SELECT CASE WHEN "requesterId"=$1 THEN "recipientId" ELSE "requesterId" END AS "id" FROM "Contact"
			WHERE "status"='ACCEPTED' AND ("requesterId"=$1 OR "recipientId"=$1)
		), mine AS MATERIALIZED (${movementSql('r."userId"=$1')}),
		theirs AS MATERIALIZED (${movementSql('r."userId" IN (SELECT "id" FROM person WHERE $2::text IS NULL OR "id"=$2)')}),
		pair AS (
			SELECT mine."id" AS "mineId", theirs."id" AS "theirsId", mine."userId" AS "mineUser", theirs."userId" AS "theirsUser",
				mine."localId" AS "mineLocal", theirs."localId" AS "theirsLocal", mine."amount"<0 AS "sent",
				mine."applied" AND theirs."applied" AS "applied",
				count(*) OVER (PARTITION BY mine."id") AS "partners", count(*) OVER (PARTITION BY theirs."id") AS "rivals"
			FROM mine JOIN theirs ON theirs."holder"=mine."party" AND theirs."party"=mine."holder"
				AND theirs."amount"=-mine."amount" AND theirs."currency"=mine."currency"
				AND CASE WHEN mine."time" IS NULL OR theirs."time" IS NULL THEN mine."date"=theirs."date"
					ELSE abs(extract(epoch FROM (mine."date"+mine."time")-(theirs."date"+theirs."time")))<=60 END
		), side AS (
			SELECT CASE WHEN "sent" THEN "mineId" ELSE "theirsId" END AS "outgoingRecordId",
				CASE WHEN "sent" THEN "theirsId" ELSE "mineId" END AS "incomingRecordId",
				CASE WHEN "sent" THEN "mineUser" ELSE "theirsUser" END AS "outgoingUserId",
				CASE WHEN "sent" THEN "theirsUser" ELSE "mineUser" END AS "incomingUserId",
				CASE WHEN "sent" THEN "mineLocal" ELSE "theirsLocal" END AS "outgoingId",
				CASE WHEN "sent" THEN "theirsLocal" ELSE "mineLocal" END AS "incomingId"
			FROM pair WHERE "applied" AND "partners"=1 AND "rivals"=1
		)
		SELECT side.* FROM side
		JOIN "Transaction" outgoing ON outgoing."id"=side."outgoingId" AND outgoing."userId"=side."outgoingUserId"
		JOIN "Transaction" incoming ON incoming."id"=side."incomingId" AND incoming."userId"=side."incomingUserId"
		WHERE outgoing."amount"=incoming."amount" AND outgoing."bookingCurrency"=incoming."bookingCurrency"
		AND ${entrySql("outgoing", "EXPENSE")} AND ${entrySql("incoming", "INCOME")}
		ORDER BY side."outgoingRecordId"`,
		[userId, personId],
	);
}

/** Turns the pair into one transfer between the two people. Neither row learns the other's account. */
async function linkPair(pair: MatchedPair) {
	const rows = await queryRaw<{ id: string }>(
		`SELECT entry."id" FROM "Transaction" entry
		WHERE (entry."id"=$1 AND ${entrySql("entry", "EXPENSE")}) OR (entry."id"=$2 AND ${entrySql("entry", "INCOME")})
		ORDER BY entry."id" FOR UPDATE OF entry`,
		[pair.outgoingId, pair.incomingId],
	);
	if (rows.length !== 2) return false;
	// Nobody registered it by hand: each side counts the other person as its author, so an edit never reaches the
	// other person's entry.
	await queryRaw(
		`UPDATE "Transaction" entry SET "type"='TRANSFER',"storeName"=NULL,"counterpartTransactionId"=link."otherId",
			"counterpartUserId"=link."personId","linkedByUserId"=link."personId","updatedAt"=now()
		FROM (VALUES ($1::text,$2::text,$4::text),($2::text,$1::text,$3::text)) AS link("id","otherId","personId")
		WHERE entry."id"=link."id"`,
		[pair.outgoingId, pair.incomingId, pair.outgoingUserId, pair.incomingUserId],
	);
	await refreshAppliedSnapshots(pair.outgoingUserId, pair.outgoingId);
	await refreshAppliedSnapshots(pair.incomingUserId, pair.incomingId);
	// Kept after either person undoes it, so the same pair is never joined again.
	await queryRaw(`UPDATE "BankSyncRecord" SET "transferMatchedAt"=now() WHERE "id"=ANY($1::text[])`, [
		[pair.outgoingRecordId, pair.incomingRecordId],
	]);
	return true;
}

/**
 * Joins the transfers the user and their contacts made to each other. Being contacts is the consent of both for it.
 * `affectedUsers` lists whose caches read each person's entries. Returns those of the people whose entries changed.
 */
export async function matchContactTransfers(
	userId: string,
	affectedUsers: (userId: string) => Promise<string[]>,
	namespaces: CacheNamespace[],
) {
	const changed = new Set<string>();
	const pairs = await findContactTransferPairs(userId);
	const people = new Set(
		pairs.map(pair => (pair.outgoingUserId === userId ? pair.incomingUserId : pair.outgoingUserId)),
	);
	for (const personId of people) {
		const affected = [...new Set((await Promise.all([userId, personId].map(affectedUsers))).flat())];
		const linked = await withWorkerCacheWrite(affected, namespaces, async () => {
			// Same order for everyone: the other person's run may be doing this at the same moment.
			await queryRaw(
				`SELECT "userId" FROM "BankSyncConfig" WHERE "userId"=ANY($1::text[]) ORDER BY "userId" FOR UPDATE`,
				[[userId, personId]],
			);
			let count = 0;
			for (const pair of await findContactTransferPairs(userId, personId))
				if (await linkPair(pair)) count++;
			return count;
		});
		if (linked) for (const id of affected) changed.add(id);
	}
	return [...changed];
}
