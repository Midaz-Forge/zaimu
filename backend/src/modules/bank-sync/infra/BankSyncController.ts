import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { invalidateUserCaches } from "~/shared/infra/cache/global-invalidation";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { cancelSync } from "../application/cancel-sync";
import {
	createConnection,
	disconnect,
	getConfiguration,
	listInstitutions,
	reauthorizeConnection,
	refreshConnection,
	saveBinding,
	supportedCountries,
} from "../application/configuration";
import { listBankLoans } from "../application/loan-reviews";
import { LOAN_NAMESPACES, resolveBankLoan, resolveBankPayment } from "../application/loans";
import { applyStoreRule, listMissingStores, removeStoreRule } from "../application/missing-stores";
import { previewCardCalendar, previewRemoteTransactions } from "../application/remote-transactions";
import { affectedUsers, startSync, syncStatus } from "../application/sync";
import {
	BankLoansReturn,
	BindingDTO,
	CardCalendarReturn,
	ConfigurationReturn,
	CreateConnectionDTO,
	CreateConnectionReturn,
	InstitutionsReturn,
	MissingStoresReturn,
	ReauthorizeConnectionDTO,
	RemoteTransactionsReturn,
	ResolveBankLoanDTO,
	ResolveBankLoanPaymentDTO,
	StoreRuleDTO,
	StoreRuleResult,
	SuccessReturn,
	SupportedCountriesReturn,
	SyncStartReturn,
	SyncStatusReturn,
} from "./BankSyncDTO";

/** Loan writes leave through this route instead of `/loans`, so it retires the caches they change itself. */
const writeLoans = async (userId: string, operation: () => Promise<void>) => {
	await withWorkerCacheWrite(await affectedUsers(userId), LOAN_NAMESPACES, operation);
	return { success: true };
};
const rowId = t.String({ maxLength: 36, minLength: 1 });

export const BankSyncController = new Elysia({ prefix: "/bank-sync" })
	.get("/", async ({ request }) => getConfiguration(await requireUserId(request)), {
		detail: { operationId: "getBankSync" },
		response: ConfigurationReturn,
	})
	// Public: guests and the settings menu need to know whether the user's country has bank sync at all.
	.get("/countries", () => ({ countries: supportedCountries() }), {
		detail: { operationId: "getBankSyncCountries" },
		response: SupportedCountriesReturn,
	})
	.get(
		"/providers/:provider/institutions",
		async ({ request, params }) => listInstitutions(await requireUserId(request), params.provider),
		{
			detail: { operationId: "getBankSyncProvidersByProviderInstitutions" },
			response: InstitutionsReturn,
		},
	)
	.post("/connections", async ({ request, body }) => createConnection(await requireUserId(request), body), {
		body: CreateConnectionDTO,
		detail: { operationId: "postBankSyncConnections" },
		response: CreateConnectionReturn,
	})
	.post(
		"/connections/:id/refresh",
		async ({ request, params }) => refreshConnection(await requireUserId(request), params.id),
		{
			detail: { operationId: "postBankSyncConnectionsByIdRefresh" },
			response: ConfigurationReturn,
		},
	)
	.post(
		"/connections/:id/reauthorize",
		async ({ request, params, body }) =>
			reauthorizeConnection(await requireUserId(request), params.id, body),
		{
			body: ReauthorizeConnectionDTO,
			detail: { operationId: "postBankSyncConnectionsByIdReauthorize" },
			response: CreateConnectionReturn,
		},
	)
	.get(
		"/connections/:id/accounts/:accountId/transactions",
		async ({ request, params }) =>
			previewRemoteTransactions(await requireUserId(request), params.id, params.accountId),
		{
			detail: { operationId: "getBankSyncConnectionsByIdAccountsByAccountIdTransactions" },
			response: RemoteTransactionsReturn,
		},
	)
	.get(
		"/connections/:id/accounts/:accountId/card-calendar",
		async ({ request, params }) =>
			previewCardCalendar(await requireUserId(request), params.id, params.accountId),
		{
			detail: { operationId: "getBankSyncConnectionsByIdAccountsByAccountIdCardCalendar" },
			response: CardCalendarReturn,
		},
	)
	.put(
		"/connections/:id/bindings",
		async ({ request, params, body }) => {
			const userId = await requireUserId(request);
			await saveBinding(userId, params.id, body);
			// Linking can declare the bank's currency on the account.
			await invalidateUserCaches([userId], {
				namespaces: ["accounts:list", "accounts:detail", "dashboard"],
			});
			return { success: true };
		},
		{
			body: BindingDTO,
			detail: { operationId: "putBankSyncConnectionsByIdBindings" },
			response: SuccessReturn,
		},
	)
	.get("/loans", async ({ request }) => listBankLoans(await requireUserId(request)), {
		detail: { operationId: "getBankSyncLoans" },
		response: BankLoansReturn,
	})
	.post(
		"/loans/:id/resolve",
		async ({ request, params, body }) => {
			const userId = await requireUserId(request);
			return writeLoans(userId, () => resolveBankLoan(userId, params.id, body));
		},
		{
			body: ResolveBankLoanDTO,
			detail: { operationId: "postBankSyncLoansByIdResolve" },
			params: t.Object({ id: rowId }),
			response: SuccessReturn,
		},
	)
	.post(
		"/loans/:id/payments/:paymentId",
		async ({ request, params, body }) => {
			const userId = await requireUserId(request);
			return writeLoans(userId, () =>
				resolveBankPayment(userId, params.id, params.paymentId, body.transactionId),
			);
		},
		{
			body: ResolveBankLoanPaymentDTO,
			detail: { operationId: "postBankSyncLoansByIdPaymentsByPaymentId" },
			params: t.Object({ id: rowId, paymentId: t.String({ maxLength: 200, minLength: 1 }) }),
			response: SuccessReturn,
		},
	)
	.get("/stores", async ({ request }) => listMissingStores(await requireUserId(request)), {
		detail: { operationId: "getBankSyncStores" },
		response: MissingStoresReturn,
	})
	.post("/stores/rules", async ({ request, body }) => applyStoreRule(await requireUserId(request), body), {
		body: StoreRuleDTO,
		detail: { operationId: "postBankSyncStoresRules" },
		response: StoreRuleResult,
	})
	.delete(
		"/stores/rules/:id",
		async ({ request, params }) => {
			await removeStoreRule(await requireUserId(request), params.id);
			return { success: true };
		},
		{
			detail: { operationId: "deleteBankSyncStoresRulesById" },
			params: t.Object({ id: rowId }),
			response: SuccessReturn,
		},
	)
	.delete(
		"/connections/:id",
		async ({ request, params }) => {
			await disconnect(await requireUserId(request), params.id);
			return { success: true };
		},
		{ detail: { operationId: "deleteBankSyncConnectionsById" }, response: SuccessReturn },
	)
	.delete(
		"/",
		async ({ request }) => {
			await disconnect(await requireUserId(request));
			return { success: true };
		},
		{ detail: { operationId: "deleteBankSync" }, response: SuccessReturn },
	)
	.post(
		"/sync",
		async ({ request, body }) => startSync(await requireUserId(request), body.force, body.full),
		{
			body: t.Object({ force: t.Optional(t.Boolean()), full: t.Optional(t.Boolean()) }),
			detail: { operationId: "postBankSyncSync" },
			response: SyncStartReturn,
		},
	)
	.delete("/sync", async ({ request }) => cancelSync(await requireUserId(request)), {
		detail: { operationId: "deleteBankSyncSync" },
		response: SuccessReturn,
	})
	.get("/sync", async ({ request, query }) => syncStatus(await requireUserId(request), query.runId), {
		detail: { operationId: "getBankSyncSync" },
		query: t.Object({ runId: t.Optional(t.String({ maxLength: 36 })) }),
		response: SyncStatusReturn,
	});
