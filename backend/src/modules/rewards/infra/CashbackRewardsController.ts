import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { HttpException } from "~/shared/errors";
import { withRawTransaction } from "~/shared/infra/sql";
import {
	addCashbackPrograms,
	cancelCashback,
	confirmCashback,
	listCashback,
	postponeCashback,
	reopenCashback,
} from "../application/cashback-actions";
import { AddCashbackBody, CashbackRewardReturn, ConfirmCashbackBody } from "./CashbackRewardsDTO";

const params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const SuccessReturn = t.Object({ success: t.Boolean() });

/** Cashback belongs to the owner of the purchase; shares show the purchases, not the drafts. */
export const CashbackRewardsController = new Elysia({
	detail: { tags: ["Cashback Rewards"] },
	prefix: "/cashback-rewards",
})
	.get("/", async ({ query, request }) => listCashback(await requireUserId(request), query), {
		detail: { operationId: "getCashbackRewards" },
		query: t.Object({
			creditPurchaseId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
			transactionId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
		}),
		response: t.Array(CashbackRewardReturn),
	})
	.post(
		"/",
		async ({ body, request }) => {
			const userId = await requireUserId(request);
			const { creditPurchaseId, transactionId, ...program } = body;
			if (Boolean(creditPurchaseId) === Boolean(transactionId))
				throw new HttpException("Informe a compra que rendeu o cashback", 400);
			await withRawTransaction(query =>
				addCashbackPrograms(
					query,
					userId,
					creditPurchaseId ? { creditPurchaseId } : { transactionId: transactionId! },
					[program],
				),
			);
			return { success: true };
		},
		{
			body: AddCashbackBody,
			detail: { operationId: "postCashbackRewards" },
			response: SuccessReturn,
		},
	)
	.patch(
		"/:id",
		async ({ body, params, request }) => {
			await postponeCashback(await requireUserId(request), params.id, body.estimatedDate);
			return { success: true };
		},
		{
			body: t.Object({ estimatedDate: t.String({ format: "date" }) }),
			detail: { operationId: "patchCashbackRewardsById" },
			params,
			response: SuccessReturn,
		},
	)
	.post(
		"/:id/confirm",
		async ({ body, params, request }) => ({
			transactionId: await confirmCashback(await requireUserId(request), params.id, body),
		}),
		{
			body: ConfirmCashbackBody,
			detail: { operationId: "postCashbackRewardsByIdConfirm" },
			params,
			response: t.Object({ transactionId: t.String() }),
		},
	)
	.post(
		"/:id/cancel",
		async ({ params, request }) => {
			await cancelCashback(await requireUserId(request), params.id);
			return { success: true };
		},
		{ detail: { operationId: "postCashbackRewardsByIdCancel" }, params, response: SuccessReturn },
	)
	.post(
		"/:id/reopen",
		async ({ params, request }) => {
			await reopenCashback(await requireUserId(request), params.id);
			return { success: true };
		},
		{ detail: { operationId: "postCashbackRewardsByIdReopen" }, params, response: SuccessReturn },
	);
