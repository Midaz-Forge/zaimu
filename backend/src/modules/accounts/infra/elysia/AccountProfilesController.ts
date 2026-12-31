import { Elysia, t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireEditableOwner } from "~/modules/auth/ownership";
import { requireAdmin } from "~/modules/taxes/admin-access";
import { withRawTransaction } from "~/shared/infra/sql";
import {
	createYieldProfile,
	deleteYieldProfile,
	getAccountProfiles,
	listPendingYieldProfileProposals,
	listYieldProfileProposals,
	listYieldProfiles,
	reviewYieldProfileProposal,
	saveAccountProfilePeriods,
	suggestYieldProfile,
	updateYieldProfile,
} from "../../application/account-profiles";
import {
	AccountProfilesReturn,
	ProfilePeriodsBody,
	YieldProfileInput,
	YieldProfileProposalBody,
	YieldProfileProposalReturn,
	YieldProfileReturn,
	YieldProfileReviewProposalReturn,
} from "../dto/account-profile";

const Params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const SuccessReturn = t.Object({ success: t.Boolean() });
const ProposalMutationReturn = t.Object({ id: t.String(), status: t.String() });
const accountOwner = async (request: Request, id: string) =>
	requireEditableOwner("FinancialAccount", id, await requireUserId(request), "Conta não encontrada");

/** Global yield profiles managed by admins, their user suggestions, and each account's profile timeline. */
export const AccountProfilesController = new Elysia({ prefix: "/financial-accounts" })
	.get("/yield-profiles", async ({ request }) => listYieldProfiles(await requireUserId(request)), {
		detail: { operationId: "getFinancialAccountsYieldProfiles", tags: ["Accounts"] },
		response: t.Array(YieldProfileReturn),
	})
	.post(
		"/yield-profiles",
		async ({ body, request }) => createYieldProfile(await requireAdmin(request), body),
		{
			body: YieldProfileInput,
			detail: { operationId: "postFinancialAccountsYieldProfiles", tags: ["Accounts"] },
			response: YieldProfileReturn,
		},
	)
	.put(
		"/yield-profiles/:id",
		async ({ body, params, request }) => {
			await requireAdmin(request);
			return updateYieldProfile(params.id, body);
		},
		{
			body: YieldProfileInput,
			detail: { operationId: "putFinancialAccountsYieldProfilesById", tags: ["Accounts"] },
			params: Params,
			response: YieldProfileReturn,
		},
	)
	.delete(
		"/yield-profiles/:id",
		async ({ params, request }) => {
			await requireAdmin(request);
			await deleteYieldProfile(params.id);
			return { success: true };
		},
		{
			detail: { operationId: "deleteFinancialAccountsYieldProfilesById", tags: ["Accounts"] },
			params: Params,
			response: SuccessReturn,
		},
	)
	.get(
		"/yield-profile-proposals",
		async ({ request }) => listYieldProfileProposals(await requireUserId(request)),
		{
			detail: { operationId: "getFinancialAccountsYieldProfileProposals", tags: ["Accounts"] },
			response: t.Array(YieldProfileProposalReturn),
		},
	)
	.post(
		"/yield-profile-proposals",
		async ({ body, request }) => suggestYieldProfile(await requireUserId(request), body),
		{
			body: YieldProfileProposalBody,
			detail: { operationId: "postFinancialAccountsYieldProfileProposals", tags: ["Accounts"] },
			response: ProposalMutationReturn,
		},
	)
	.get(
		"/yield-profile-proposals/review",
		async ({ request }) => {
			await requireAdmin(request);
			return listPendingYieldProfileProposals();
		},
		{
			detail: { operationId: "getFinancialAccountsYieldProfileProposalsReview", tags: ["Accounts"] },
			response: t.Array(YieldProfileReviewProposalReturn),
		},
	)
	.post(
		"/yield-profile-proposals/review/:id",
		async ({ body, params, request }) =>
			reviewYieldProfileProposal(
				await requireAdmin(request),
				params.id,
				body.action,
				body.reason,
				body.confirmedVersion,
			),
		{
			body: t.Object({
				action: t.Union([t.Literal("APPROVE"), t.Literal("REJECT")]),
				confirmedVersion: t.Optional(t.Integer({ minimum: 1 })),
				reason: t.Optional(t.String({ maxLength: 2000 })),
			}),
			detail: {
				operationId: "postFinancialAccountsYieldProfileProposalsReviewById",
				tags: ["Accounts"],
			},
			params: Params,
			response: ProposalMutationReturn,
		},
	)
	.get(
		"/:id/profiles",
		async ({ params, request }) => {
			await accountOwner(request, params.id);
			return getAccountProfiles(params.id);
		},
		{
			detail: { operationId: "getFinancialAccountsByIdProfiles", tags: ["Accounts"] },
			params: Params,
			response: AccountProfilesReturn,
		},
	)
	.put(
		"/:id/profile-periods",
		async ({ body, params, request }) => {
			await accountOwner(request, params.id);
			await withRawTransaction(() => saveAccountProfilePeriods(params.id, body.periods));
			return { success: true };
		},
		{
			body: ProfilePeriodsBody,
			detail: { operationId: "putFinancialAccountsByIdProfilePeriods", tags: ["Accounts"] },
			params: Params,
			response: SuccessReturn,
		},
	);
