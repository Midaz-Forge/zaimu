import { businessNow } from "@zaimu/finance/time-zone";
import { namespacesForEvent } from "~/shared/application/cache-invalidation";
import { createEventEnvelope } from "~/shared/application/events";
import { withShareRecipients } from "~/shared/infra/cache/worker-cache-commands";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { PostgresOutbox } from "~/shared/infra/outbox";
import { serviceNamespace } from "~/shared/infra/service-namespace";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { type ChangedSource, refreshCashback, sweepOrphanRewards } from "./reconcile-cashback";

const BATCH = 100;

/** `cashbackDue` only refreshes the feed; `transaction` also what the booked entries changed. */
const event = (aggregateType: "cashbackDue" | "transaction", userId: string) =>
	createEventEnvelope({
		aggregateId: "cashback",
		aggregateType,
		correlationId: crypto.randomUUID(),
		eventType: "updated",
		payload: {},
		userIds: [userId],
	});

interface RefreshRow extends Record<string, unknown> {
	creditPurchaseId: string | null;
	id: string;
	rematch: boolean;
	transactionId: string | null;
}

/** Work left for the system: edits made through a share, deleted purchases and rewards still without a quote. */
async function settleOwner(userId: string) {
	const transactionEvent = event("transaction", userId);
	const namespaces = [
		...namespacesForEvent(transactionEvent),
		"credit-cards:overview" as const,
		"credit-cards:statements" as const,
	];
	await withWorkerCacheWrite(await withShareRecipients([userId]), namespaces, () =>
		withRawTransaction(async query => {
			const queued = await query<RefreshRow>(
				`DELETE FROM "CashbackRefresh" WHERE "id" IN (SELECT "id" FROM "CashbackRefresh" WHERE "userId"=$1 AND ("environment" IS NULL OR "environment"=$2) ORDER BY "createdAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING "id","creditPurchaseId","transactionId","rematch"`,
				[userId, serviceNamespace()],
			);
			// Touching the rows spaces the retries out while the quote stays unavailable.
			const unquoted = await query<RefreshRow>(
				`UPDATE "CashbackReward" SET "updatedAt"=now() WHERE "id" IN (SELECT "id" FROM "CashbackReward" WHERE "userId"=$1 AND "amount" IS NULL AND "creditTransactionId" IS NULL AND "cancelledAt" IS NULL AND "updatedAt"<now()-interval '1 hour' LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING "id","creditPurchaseId","transactionId",false AS "rematch"`,
				[userId],
			);
			await refreshCashback(
				query,
				userId,
				[...queued, ...unquoted].flatMap(
					({ creditPurchaseId, rematch, transactionId }): ChangedSource[] =>
						creditPurchaseId
							? [{ rematch, source: { creditPurchaseId } }]
							: transactionId
								? [{ rematch, source: { transactionId } }]
								: [],
				),
			);
			await sweepOrphanRewards(query, userId);
			await new PostgresOutbox().append(transactionEvent);
		}),
	);
}

/** Asks once, on the expected date, whether a draft was received; postponing it asks again. */
export async function remindDueCashback(today = businessNow().toISOString().slice(0, 10)) {
	return withRawTransaction(async query => {
		const due = await query<{ id: string; name: string; userId: string }>(
			`UPDATE "CashbackReward" SET "notifiedAt"=now() WHERE "id" IN (SELECT "id" FROM "CashbackReward" WHERE "creditTransactionId" IS NULL AND "cancelledAt" IS NULL AND "notifiedAt" IS NULL AND "estimatedDate"<=$1::date
			 AND ("creditPurchaseId" IS NOT NULL OR "transactionId" IS NOT NULL)
			 AND COALESCE((SELECT sum(r."amount") FROM "CreditRefundRecord" r WHERE r."purchaseId"="CashbackReward"."creditPurchaseId" AND r."deletedAt" IS NULL),0)<"baseAmount"
			 ORDER BY "estimatedDate" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING "id","name","userId"`,
			[today],
		);
		for (const reward of due)
			await query(
				`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'CASHBACK_DUE',$3::json)`,
				[
					crypto.randomUUID(),
					reward.userId,
					JSON.stringify({ name: reward.name, rewardId: reward.id }),
				],
			);
		await new PostgresOutbox().appendMany(
			[...new Set(due.map(reward => reward.userId))].map(userId => event("cashbackDue", userId)),
		);
		return due.length;
	});
}

/** Worker tick. */
export async function settleCashback() {
	const owners = await queryRaw<{ userId: string }>(
		`SELECT "userId" FROM "CashbackRefresh" WHERE "environment" IS NULL OR "environment"=$1
		 UNION SELECT "userId" FROM "CashbackReward" WHERE ("creditPurchaseId" IS NULL AND "transactionId" IS NULL)
		 OR ("amount" IS NULL AND "creditTransactionId" IS NULL AND "cancelledAt" IS NULL AND "updatedAt"<now()-interval '1 hour') LIMIT ${BATCH}`,
		[serviceNamespace()],
	);
	for (const { userId } of owners) await settleOwner(userId);
	await remindDueCashback();
}
