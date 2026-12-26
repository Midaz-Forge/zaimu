import { queryRaw } from "~/shared/infra/sql";

interface SeparatedRecord extends Record<string, unknown> {
	createdAt: Date;
	entityId: string;
	id: string;
	kind: string;
	paymentCreditCardId: string | null;
	userId: string;
}

/**
 * The database refuses any update of a movement an account transfer separated (`DetachedFinancialRecord`), so
 * background jobs never reclassify it. An edit the user asked for lifts that protection first. Call it in the
 * same database transaction as the update: a failed edit then keeps the movement protected.
 */
export function releaseSeparatedHistory(transactionIds: string[]) {
	return queryRaw<SeparatedRecord>(
		`DELETE FROM "DetachedFinancialRecord" record USING "Transaction" movement
		 WHERE record."entityType"='Transaction' AND record."entityId"=ANY($1) AND movement."id"=record."entityId"
		 RETURNING record."id",record."userId",record."entityId",record."kind",record."createdAt",movement."paymentCreditCardId"`,
		[transactionIds],
	);
}

/** Protects released movements again, except those the edit turned into something else (a transfer, a full payment). */
export async function restoreSeparatedHistory(records: SeparatedRecord[]) {
	if (!records.length) return;
	await queryRaw(
		`INSERT INTO "DetachedFinancialRecord" ("id","userId","entityType","entityId","kind","createdAt")
		 SELECT record."id",record."userId",'Transaction',movement."id",record."kind",record."createdAt"
		 FROM jsonb_to_recordset($1::jsonb) AS record("id" varchar,"userId" varchar,"entityId" varchar,"kind" varchar,"createdAt" timestamptz,"paymentCreditCardId" varchar)
		 JOIN "Transaction" movement ON movement."id"=record."entityId"
		 WHERE movement."type"='EXPENSE'
		 AND movement."paymentCreditCardId" IS NOT DISTINCT FROM record."paymentCreditCardId"
		 AND (movement."paymentCreditCardId" IS NULL OR movement."originFinancialAccountId" IS NULL)`,
		[JSON.stringify(records)],
	);
}
