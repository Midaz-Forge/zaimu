import { normalizeTags } from "~/modules/tags/application/tag-assignments";
import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

/** Account types a viewer may point their share of another person's debt at (a reference, never a movement). */
const debtShareAccountTypes = new Set(["CHECKING", "INVESTMENT", "SAVINGS", "CASH"]);

export const isDebtShareAccountType = (type: string) => debtShareAccountTypes.has(type);

export type DebtShareSourceType = "CREDIT_PURCHASE" | "LOAN" | "TRANSACTION";

/**
 * The event must belong to an accepted connection the actor takes part in, come from the other person's ledger,
 * point at a transaction, purchase or loan, and not already have the actor's own row (the other side of a transfer).
 */
export async function requireDebtShareMirrorEvent(actorId: string, eventId: string) {
	const [row] = await queryRaw<{ eventId: string; sourceType: DebtShareSourceType | null }>(
		`SELECT mirror_event."id" AS "eventId",
			CASE WHEN mirror_src."id" IS NOT NULL THEN 'TRANSACTION'
				WHEN mirror_purchase."id" IS NOT NULL THEN 'CREDIT_PURCHASE'
				WHEN mirror_loan."id" IS NOT NULL THEN 'LOAN' END AS "sourceType"
		FROM "DebtEvent" mirror_event
		JOIN "DebtConnection" mirror_conn ON mirror_conn."id"=mirror_event."connectionId"
			AND mirror_conn."status"='ACCEPTED' AND (mirror_conn."requesterId"=$1 OR mirror_conn."recipientId"=$1)
		LEFT JOIN "DebtTransactionLink" mirror_link ON mirror_link."eventId"=mirror_event."id"
			AND mirror_link."isCreator"=true AND mirror_link."userId"=mirror_event."createdByUserId"
		LEFT JOIN "Transaction" mirror_src ON mirror_src."id"=mirror_link."transactionId"
			AND mirror_src."userId"=mirror_event."createdByUserId"
		LEFT JOIN "DebtPurchaseLink" mirror_pu_link ON mirror_pu_link."eventId"=mirror_event."id"
			AND mirror_pu_link."isCreator"=true AND mirror_pu_link."userId"=mirror_event."createdByUserId"
		LEFT JOIN "CreditEntryReference" mirror_pu_ref ON mirror_pu_ref."id"=mirror_pu_link."creditPurchaseId"
		LEFT JOIN "CreditRefundRecord" mirror_refund ON mirror_refund."id"=mirror_pu_ref."refundId"
		LEFT JOIN "CreditPurchaseRecord" mirror_purchase ON mirror_purchase."id"=COALESCE(mirror_pu_ref."purchaseId", mirror_refund."purchaseId", mirror_pu_ref."id")
			AND mirror_purchase."userId"=mirror_event."createdByUserId"
		LEFT JOIN "Loan" mirror_loan ON mirror_loan."debtEventId"=mirror_event."id"
			AND mirror_loan."userId"=mirror_event."createdByUserId"
		WHERE mirror_event."id"=$2 AND mirror_event."deletedAt" IS NULL AND mirror_event."createdByUserId" <> $1
			AND mirror_event."effect" <> 0
			AND (mirror_src."id" IS NOT NULL OR mirror_purchase."id" IS NOT NULL OR mirror_loan."id" IS NOT NULL)
			AND NOT (mirror_src."id" IS NOT NULL AND EXISTS (
				SELECT 1 FROM "Transaction" mirror_own WHERE mirror_own."userId"=$1 AND mirror_own."counterpartTransactionId"=mirror_src."id"))
		LIMIT 1`,
		[actorId, eventId],
	);
	if (!row?.sourceType) throw new HttpException("Dívida não encontrada", 404);
	return { eventId: row.eventId, sourceType: row.sourceType };
}

async function requireOwnShareAccount(actorId: string, accountId: string) {
	const [account] = await queryRaw<{ type: string; userId: string }>(
		`SELECT "type"::text AS "type","userId" FROM "FinancialAccount" WHERE "id"=$1`,
		[accountId],
	);
	if (!account || account.userId !== actorId)
		throw new HttpException("Conta financeira não encontrada", 404);
	if (!isDebtShareAccountType(account.type))
		throw new HttpException("Selecione uma conta de saldo para a sua parte", 400);
}

/** Saves the viewer's own tags and reference account on a mirrored debt share. Only the viewer's choice changes. */
export async function updateDebtShareMirror(input: {
	actorId: string;
	eventId: string;
	financialAccountId?: null | string;
	tags?: readonly string[];
}) {
	await requireDebtShareMirrorEvent(input.actorId, input.eventId);
	if (input.financialAccountId) await requireOwnShareAccount(input.actorId, input.financialAccountId);
	const [existing] = await queryRaw<{ financialAccountId: null | string; tags: string[] }>(
		`SELECT "financialAccountId","tags" FROM "DebtEventPreference" WHERE "eventId"=$1 AND "userId"=$2`,
		[input.eventId, input.actorId],
	);
	const financialAccountId =
		input.financialAccountId === undefined
			? (existing?.financialAccountId ?? null)
			: input.financialAccountId;
	const tags = input.tags === undefined ? (existing?.tags ?? []) : normalizeTags(input.tags);
	if (!financialAccountId && tags.length === 0) {
		if (existing)
			await queryRaw(`DELETE FROM "DebtEventPreference" WHERE "eventId"=$1 AND "userId"=$2`, [
				input.eventId,
				input.actorId,
			]);
		return { success: true as const };
	}
	await queryRaw(
		`INSERT INTO "DebtEventPreference" ("id","eventId","userId","financialAccountId","tags")
		VALUES ($1,$2,$3,$4,$5::varchar[])
		ON CONFLICT ("eventId","userId") DO UPDATE SET
			"financialAccountId"=EXCLUDED."financialAccountId","tags"=EXCLUDED."tags","updatedAt"=now()`,
		[crypto.randomUUID(), input.eventId, input.actorId, financialAccountId, tags],
	);
	return { success: true as const };
}
