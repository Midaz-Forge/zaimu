import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireVisibleOwner } from "~/modules/auth/ownership";
import { HttpException } from "~/shared/errors";
import { getPointsRedemption, pointsRedemptionSummary } from "../application/points-redemptions";

const Kind = t.Union([
	t.Literal("BILL_PAYMENT"),
	t.Literal("CASH"),
	t.Literal("MILES"),
	t.Literal("PRODUCT"),
]);

export const PointsRedemptionSummaryReturn = t.Object({
	byKind: t.Array(t.Object({ count: t.Number(), kind: Kind, points: t.Number() })),
	count: t.Number(),
	points: t.Number(),
	references: t.Array(
		t.Object({ amount: t.Number(), count: t.Number(), currency: t.String(), points: t.Number() }),
	),
});
export type PointsRedemptionSummaryReturn = typeof PointsRedemptionSummaryReturn.static;

export const PointsRedemptionReturn = t.Object({
	id: t.String(),
	kind: Kind,
	programId: t.Nullable(t.String()),
	programName: t.Nullable(t.String()),
	receivedUnits: t.Nullable(t.String()),
	referenceAmount: t.Nullable(t.String()),
	referenceCurrency: t.Nullable(t.String()),
	transactionId: t.String(),
});
export type PointsRedemptionReturn = typeof PointsRedemptionReturn.static;

export const PointsRedemptionsController = new Elysia({
	detail: { tags: ["Points Redemptions"] },
	prefix: "/points-redemptions",
})
	.get(
		"/summary",
		async ({ query, request }) =>
			pointsRedemptionSummary(await requireUserId(request), query.financialAccountId),
		{
			detail: { operationId: "getPointsRedemptionsSummary" },
			query: t.Object({ financialAccountId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: PointsRedemptionSummaryReturn,
		},
	)
	.get(
		"/by-transaction/:transactionId",
		async ({ params, request }) => {
			const userId = await requireUserId(request);
			await requireVisibleOwner("Transaction", params.transactionId, userId, "Resgate não encontrado");
			const row = await getPointsRedemption(params.transactionId);
			if (!row) throw new HttpException("Resgate não encontrado", 404);
			return {
				...row,
				programName: row.programName ?? null,
			};
		},
		{
			detail: { operationId: "getPointsRedemptionsByTransactionByTransactionId" },
			params: t.Object({ transactionId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: PointsRedemptionReturn,
		},
	);
