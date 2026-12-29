import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { addAddresses, listAddresses, removeAddress, requestSync } from "../application/addresses";
import { decideToken, listReviews, resolveDuplicate } from "../application/reviews";
import {
	AddChainAddressesDTO,
	ChainSyncQueuedReturn,
	ChainSyncReturn,
	ChainSyncSuccessReturn,
	DecideChainTokenDTO,
	RequestChainSyncDTO,
	ResolveChainDuplicateDTO,
} from "./ChainSyncDTO";

const params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const tags = ["ChainSync"];

export const ChainSyncController = new Elysia({ prefix: "/chain-sync" })
	.get(
		"/",
		async ({ request }) => {
			const userId = await requireUserId(request);
			const [addresses, reviews] = await Promise.all([listAddresses(userId), listReviews(userId)]);
			return { addresses, ...reviews } as typeof ChainSyncReturn.static;
		},
		{ detail: { operationId: "getChainSync", tags }, response: ChainSyncReturn },
	)
	.post("/addresses", async ({ request, body }) => addAddresses(await requireUserId(request), body), {
		body: AddChainAddressesDTO,
		detail: { operationId: "postChainSyncAddresses", tags },
		response: ChainSyncSuccessReturn,
	})
	.delete(
		"/addresses/:id",
		async ({ request, params }) => removeAddress(await requireUserId(request), params.id),
		{
			detail: { operationId: "deleteChainSyncAddressesById", tags },
			params,
			response: ChainSyncSuccessReturn,
		},
	)
	.post(
		"/sync",
		async ({ request, body }) => requestSync(await requireUserId(request), body.financialAccountId),
		{
			body: RequestChainSyncDTO,
			detail: { operationId: "postChainSyncSync", tags },
			response: ChainSyncQueuedReturn,
		},
	)
	.post("/tokens", async ({ request, body }) => decideToken(await requireUserId(request), body), {
		body: DecideChainTokenDTO,
		detail: { operationId: "postChainSyncTokens", tags },
		response: ChainSyncSuccessReturn,
	})
	.post(
		"/records/:id/resolve",
		async ({ request, params, body }) =>
			resolveDuplicate(await requireUserId(request), params.id, body.action),
		{
			body: ResolveChainDuplicateDTO,
			detail: { operationId: "postChainSyncRecordsByIdResolve", tags },
			params,
			response: ChainSyncSuccessReturn,
		},
	);
