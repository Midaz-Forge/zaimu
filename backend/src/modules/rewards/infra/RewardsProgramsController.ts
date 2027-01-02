import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireAdmin } from "~/modules/taxes/admin-access";
import {
	createCatalogRewardsProgram,
	createRewardsProgram,
	listRewardsPrograms,
	listRewardsProgramSuggestions,
	reviewRewardsProgram,
} from "../application/rewards-programs";
import { RewardsProgramBody, RewardsProgramReturn } from "./RewardsProgramsDTO";

const params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });

/** Global rewards programs: admin catalog plus suggestions created by users. */
export const RewardsProgramsController = new Elysia({
	detail: { tags: ["Rewards Programs"] },
	prefix: "/rewards-programs",
})
	.get("/", async ({ request }) => listRewardsPrograms(await requireUserId(request)), {
		detail: { operationId: "getRewardsPrograms" },
		response: t.Array(RewardsProgramReturn),
	})
	.post("/", async ({ body, request }) => createRewardsProgram(await requireUserId(request), body), {
		body: RewardsProgramBody,
		detail: { operationId: "postRewardsPrograms" },
		response: RewardsProgramReturn,
	})
	.get(
		"/suggestions",
		async ({ request }) => (await requireAdmin(request), listRewardsProgramSuggestions()),
		{
			detail: { operationId: "getRewardsProgramSuggestions" },
			response: t.Array(RewardsProgramReturn),
		},
	)
	.post(
		"/catalog",
		async ({ body, request }) => (await requireAdmin(request), createCatalogRewardsProgram(body)),
		{
			body: RewardsProgramBody,
			detail: { operationId: "postRewardsProgramsCatalog" },
			response: RewardsProgramReturn,
		},
	)
	.post(
		"/suggestions/:id/approve",
		async ({ params, request }) => (
			await requireAdmin(request),
			reviewRewardsProgram(params.id, "APPROVED")
		),
		{
			detail: { operationId: "postRewardsProgramSuggestionsByIdApprove" },
			params,
			response: RewardsProgramReturn,
		},
	)
	.post(
		"/suggestions/:id/reject",
		async ({ params, request }) => (
			await requireAdmin(request),
			reviewRewardsProgram(params.id, "REJECTED")
		),
		{
			detail: { operationId: "postRewardsProgramSuggestionsByIdReject" },
			params,
			response: RewardsProgramReturn,
		},
	);
