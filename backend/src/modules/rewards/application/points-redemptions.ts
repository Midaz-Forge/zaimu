import { HttpException } from "~/shared/errors";
import { nullableNumeric, queryRaw } from "~/shared/infra/sql";
import type { NormalizedPointsRedemption, PointsRedemptionKind } from "../domain/points-redemption";
import type { RawQuery } from "./cashback-types";

export interface PointsRedemptionRow {
	id: string;
	kind: PointsRedemptionKind;
	programId: string | null;
	programName?: string | null;
	receivedUnits: string | null;
	referenceAmount: string | null;
	referenceCurrency: string | null;
	transactionId: string;
}

export async function getPointsRedemption(transactionId: string) {
	const [row] = await queryRaw<PointsRedemptionRow>(
		`SELECT r.id, r."transactionId", r.kind, r."programId", p.name AS "programName", r."receivedUnits"::text, r."referenceAmount"::text, r."referenceCurrency"
		 FROM "PointsRedemption" r LEFT JOIN "RewardsProgram" p ON p.id=r."programId" WHERE r."transactionId"=$1`,
		[transactionId],
	);
	return row ?? null;
}

/** Creates or replaces the redemption row linked to a transaction. */
export async function savePointsRedemption(
	query: RawQuery,
	input: { userId: string; transactionId: string; redemption: NormalizedPointsRedemption },
) {
	const { redemption } = input;
	const values = {
		kind: redemption.kind,
		programId: redemption.programId,
		receivedUnits: nullableNumeric<38, 18>(redemption.receivedUnits),
		referenceAmount: nullableNumeric<20, 6>(redemption.referenceAmount),
		referenceCurrency: redemption.referenceCurrency,
		updatedAt: new Date(),
	};
	await query(
		`INSERT INTO "PointsRedemption" (id, "userId", "transactionId", kind, "programId", "receivedUnits", "referenceAmount", "referenceCurrency", "updatedAt")
		 VALUES ($1,$2,$3,$4::"PointsRedemptionKind",$5,$6,$7,$8,NOW())
		 ON CONFLICT ("transactionId") DO UPDATE SET kind=EXCLUDED.kind, "programId"=EXCLUDED."programId",
		 "receivedUnits"=EXCLUDED."receivedUnits", "referenceAmount"=EXCLUDED."referenceAmount",
		 "referenceCurrency"=EXCLUDED."referenceCurrency", "updatedAt"=NOW()`,
		[
			crypto.randomUUID(),
			input.userId,
			input.transactionId,
			values.kind,
			values.programId,
			values.receivedUnits,
			values.referenceAmount,
			values.referenceCurrency,
		],
	);
}

export interface PointsRedemptionSummary {
	byKind: { count: number; kind: PointsRedemptionKind; points: number }[];
	count: number;
	points: number;
	references: { amount: number; count: number; currency: string; points: number }[];
}

/** Redeemed points and realized value of one points account, for the account summary. */
export async function pointsRedemptionSummary(
	userId: string,
	financialAccountId: string,
): Promise<PointsRedemptionSummary> {
	const [account] = await queryRaw<{ id: string }>(
		`SELECT a.id FROM "FinancialAccount" a JOIN "RewardsAccount" r ON r."financialAccountId"=a.id WHERE a.id=$1 AND a."userId"=$2 AND r.kind='POINTS'`,
		[financialAccountId, userId],
	);
	if (!account) throw new HttpException("Conta de pontos não encontrada", 404);
	const byKind = await queryRaw<{ kind: PointsRedemptionKind; count: number; points: string }>(
		`SELECT r.kind, COUNT(*)::int AS count, COALESCE(SUM(t.amount), 0)::text AS points
		 FROM "PointsRedemption" r JOIN "Transaction" t ON t.id=r."transactionId"
		 WHERE t."originFinancialAccountId"=$1 GROUP BY r.kind ORDER BY r.kind`,
		[financialAccountId],
	);
	const references = await queryRaw<{
		currency: string;
		amount: string;
		points: string;
		count: number;
	}>(
		`SELECT r."referenceCurrency" AS currency, COALESCE(SUM(r."referenceAmount"), 0)::text AS amount,
		 COALESCE(SUM(t.amount), 0)::text AS points, COUNT(*)::int AS count
		 FROM "PointsRedemption" r JOIN "Transaction" t ON t.id=r."transactionId"
		 WHERE t."originFinancialAccountId"=$1 AND r."referenceAmount" IS NOT NULL AND r."referenceCurrency" IS NOT NULL
		 GROUP BY r."referenceCurrency" ORDER BY r."referenceCurrency"`,
		[financialAccountId],
	);
	const kinds = byKind.map(row => ({ ...row, points: Number(row.points) }));
	const refs = references.map(row => ({
		...row,
		amount: Number(row.amount),
		points: Number(row.points),
	}));
	return {
		byKind: kinds,
		count: kinds.reduce((sum, row) => sum + row.count, 0),
		points: kinds.reduce((sum, row) => sum + row.points, 0),
		references: refs,
	};
}
