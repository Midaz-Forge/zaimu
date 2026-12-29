import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

/** Pending anticipations a saved refund review absorbs, by id, with the refund that settles each of them. */
export async function absorbedAnticipations(importId: string): Promise<Map<string, string>> {
	const rows = await queryRaw<{ anticipationId: string; refundId: string }>(
		`SELECT "refundReview"->>'anticipationItemId' AS "anticipationId", "id" AS "refundId"
		 FROM "CreditCardImportItem"
		 WHERE "creditCardImportId"=$1 AND "refundReview"->>'anticipationItemId' IS NOT NULL
		 ORDER BY "createdAt" DESC, "id" DESC`,
		[importId],
	);
	return new Map(rows.map(row => [row.anticipationId, row.refundId]));
}

/** An absorbed anticipation only changes through its refund: it is never edited, reconciled or approved alone. */
export async function assertNotAbsorbed(importId: string, itemIds: readonly string[]) {
	const absorbed = await absorbedAnticipations(importId);
	if (itemIds.some(id => absorbed.has(id)))
		throw new HttpException(
			"Esta antecipação está vinculada a um reembolso pendente; revise ou aprove o reembolso",
			409,
		);
}
