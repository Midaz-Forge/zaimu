import { Elysia, t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireEditableOwner } from "~/modules/auth/ownership";
import { withRawTransaction } from "~/shared/infra/sql";
import {
	createYieldProfile,
	deleteYieldProfile,
	getAccountProfiles,
	listYieldProfiles,
	saveAccountProfilePeriods,
	updateYieldProfile,
} from "../../application/account-profiles";
import {
	AccountProfilesReturn,
	ProfilePeriodsBody,
	YieldProfileInput,
	YieldProfileReturn,
} from "../dto/account-profile";

const Params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const SuccessReturn = t.Object({ success: t.Boolean() });
const accountOwner = async (request: Request, id: string) =>
	requireEditableOwner("FinancialAccount", id, await requireUserId(request), "Conta não encontrada");

/** Yield profiles a user creates and the dated profile timeline of each account. */
export const AccountProfilesController = new Elysia({ prefix: "/financial-accounts" })
	.get("/yield-profiles", async ({ request }) => listYieldProfiles(await requireUserId(request)), {
		detail: { operationId: "getFinancialAccountsYieldProfiles", tags: ["Accounts"] },
		response: t.Array(YieldProfileReturn),
	})
	.post(
		"/yield-profiles",
		async ({ body, request }) => {
			const userId = await requireUserId(request);
			return withRawTransaction(() => createYieldProfile(userId, body));
		},
		{
			body: YieldProfileInput,
			detail: { operationId: "postFinancialAccountsYieldProfiles", tags: ["Accounts"] },
			response: YieldProfileReturn,
		},
	)
	.put(
		"/yield-profiles/:id",
		async ({ body, params, request }) => {
			const userId = await requireUserId(request);
			return withRawTransaction(() => updateYieldProfile(userId, params.id, body));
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
			const userId = await requireUserId(request);
			await withRawTransaction(() => deleteYieldProfile(userId, params.id));
			return { success: true };
		},
		{
			detail: { operationId: "deleteFinancialAccountsYieldProfilesById", tags: ["Accounts"] },
			params: Params,
			response: SuccessReturn,
		},
	)
	.get(
		"/:id/profiles",
		async ({ params, request }) => getAccountProfiles(await accountOwner(request, params.id), params.id),
		{
			detail: { operationId: "getFinancialAccountsByIdProfiles", tags: ["Accounts"] },
			params: Params,
			response: AccountProfilesReturn,
		},
	)
	.put(
		"/:id/profile-periods",
		async ({ body, params, request }) => {
			const ownerId = await accountOwner(request, params.id);
			await withRawTransaction(() => saveAccountProfilePeriods(ownerId, params.id, body.periods));
			return { success: true };
		},
		{
			body: ProfilePeriodsBody,
			detail: { operationId: "putFinancialAccountsByIdProfilePeriods", tags: ["Accounts"] },
			params: Params,
			response: SuccessReturn,
		},
	);
