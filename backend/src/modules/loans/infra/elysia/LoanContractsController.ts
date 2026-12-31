import { civilDate } from "@zaimu/finance/financial-indicators";
import { loanAccountAmounts } from "@zaimu/finance/loan";
import {
	activeLoanVersion,
	applyLoanSimulation,
	assertLoanQuoteAccepted,
	bankLoanEditableTermsChanged,
	bankLoanLockedFieldChange,
	editLoanContractTerms,
	loanContractEditChanges,
	outstandingLoanSchedule,
	restructureLoanContract,
	simulateLoanAnticipationByAmount,
	simulateLoanOperation,
} from "@zaimu/finance/loan-contract";
import { packLoanPlannerSnapshot } from "@zaimu/finance/loan-planner-runtime";
import { businessNow } from "@zaimu/finance/time-zone";
import { Elysia, t } from "elysia";
import { assertFiatHolding, resolveAccountAsset } from "~/modules/accounts/application/account-assets";
import { assertBalanceAccountOwnership, requireUserId } from "~/modules/auth";
import { requireEditableOwner, requireVisibleOwner, resolveCreateOwner } from "~/modules/auth/ownership";
import { ownView, requireViewContext, type ViewContext, viewIncluding } from "~/modules/auth/view-context";
import { getCurrencyRate } from "~/modules/currencies/infra/currency-exchange";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { viewCacheParameters } from "~/modules/sharing/application/shared-scope";
import { replaceEntityTags, tagEntityType } from "~/modules/tags/application/tag-assignments";
import { userFinancialDate, userFinancialTime } from "~/shared/application/financial-date";
import { HttpException } from "~/shared/errors";
import { distributedCache } from "~/shared/infra/cache";
import {
	db,
	executeStatement,
	queryFirst,
	queryRaw,
	queryRows,
	withRawTransaction,
} from "~/shared/infra/sql";
import { deleteLoan } from "../../application/delete-loan";
import { linkLoanRecurrence } from "../../application/link-loan-recurrence";
import {
	insertLoanBook,
	loadLoanBook,
	loadViewLoanBook,
	loanIsBankSynced,
	loanReferenceContext,
	saveLoanBook,
} from "../../application/loan-contracts";
import { setLoanDebtPerson, syncLoanDebtEvent } from "../../application/loan-debt";
import { inheritLoanPaymentAccount, setLoanPaymentAccount } from "../../application/loan-payment-account";
import {
	attachTransactionToLatestReceipt,
	createLoanPaymentTransaction,
	removeLoanPayment,
} from "../../application/loan-payment-transactions";
import { loanPlannerContext } from "../../application/loan-planner-context";
import { assertLoanPurchaseInput } from "../../application/loan-purchase";
import { associateTransactionWithLoan } from "../../application/loan-transaction-association";
import {
	LoanBookingDTO,
	LoanContractBookDTO,
	LoanContractTermsDTO,
	LoanSimulationInputDTO,
	LoanSimulationReturn,
} from "./LoanContractDTO";

const lenderName = async (userId: string, loanId: string) =>
	(
		await queryFirst(
			db.sql.public.Loan.select("lender")
				.where((fields, ops) => ops.and(ops.eq(fields.id, loanId), ops.eq(fields.userId, userId)))
				.build(),
		)
	)?.lender ?? "Empréstimo";
const Params = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const booking = async (
	userId: string,
	loanCurrency: string,
	amount: number,
	date: string,
	body: typeof LoanBookingDTO.static,
	actorId: string,
) => {
	if (body.accountId) {
		await assertBalanceAccountOwnership(body.accountId, userId);
		// Access to the loan never grants debiting an account of the owner that was not shared for editing.
		if (actorId !== userId) await assertBalanceAccountOwnership(body.accountId, actorId);
	}
	const accountCurrency = body.accountId
		? (await resolveAccountAsset(body.accountId, undefined, { fiatOnly: true, userId })).assetCode
		: null;
	const [accountAmount] = await loanAccountAmounts(
		[amount],
		loanCurrency,
		accountCurrency,
		body.accountAmount ?? undefined,
		(from, to) => getCurrencyRate(new Date(date), from, to),
	);
	return {
		accountAmount: accountAmount ?? null,
		accountCurrency,
		accountId: body.accountId,
		id: body.id,
		time: body.time === undefined ? await userFinancialTime(userId) : body.time,
	};
};
// The contract is a pure function of the Loan/LoanPayment rows, which every mutation path
// invalidates through the "loan" aggregate ("loans:detail").
const cachedLoanBook = (view: ViewContext, id: string) =>
	distributedCache.remember(
		view.actorId,
		"loans:detail",
		viewCacheParameters(view, { id, kind: "contract", version: 1 }),
		() => loadViewLoanBook(view, id),
	);
export const LoanContractsController = new Elysia({ detail: { tags: ["Loans"] }, prefix: "/loans" })
	.get(
		"/planner/context",
		async ({ request, query, set }) => {
			const view = await requireViewContext(request);
			const userId = view.actorId;
			// Inputs are loans, accounts, movements, schedules, debts, cards and currency preferences,
			// whose mutations all invalidate "dashboard" (see cacheInvalidationMatrix).
			const cached = await distributedCache.remember(
				userId,
				"dashboard",
				viewCacheParameters(view, { currency: query.currency, kind: "loan-planner-context-v5" }),
				async () => packLoanPlannerSnapshot(await loanPlannerContext(userId, query.currency, view)),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return undefined as never;
			}
			return cached.value;
		},
		{
			query: t.Object({ currency: t.String({ maxLength: 3, minLength: 3 }) }),
			response: t.Object({
				capturedAt: t.String(),
				conversionRates: t.Unknown(),
				holidays: t.Unknown(),
				input: t.Unknown(),
				observations: t.Optional(t.Unknown()),
				projections: t.Unknown(),
				taxDefinitions: t.Unknown(),
				yieldAccounts: t.Unknown(),
			}),
		},
	)
	.get(
		"/scenarios",
		async ({ request }) => {
			const userId = await requireUserId(request);
			return queryRows(
				db.sql.public.LoanScenario.select(
					"id",
					"userId",
					"name",
					"parameters",
					"summary",
					"createdAt",
					"updatedAt",
				)
					.where((fields, ops) => ops.eq(fields.userId, userId))
					.orderBy("updatedAt", { direction: "desc" })
					.build(),
			);
		},
		{
			response: t.Array(
				t.Object({
					createdAt: t.Date(),
					id: t.String(),
					name: t.String(),
					parameters: t.Unknown(),
					summary: t.Unknown(),
					updatedAt: t.Date(),
					userId: t.String(),
				}),
			),
		},
	)
	.post(
		"/scenarios",
		async ({ request, body }) => {
			const userId = await requireUserId(request);
			if (!body.name.trim()) throw new HttpException("Informe nome do cenário", 400);
			const [saved] = await queryRaw(
				'INSERT INTO "LoanScenario" ("id","userId","name","parameters","summary","updatedAt") VALUES ($1,$2,$3,$4::json,$5::json,NOW()) ON CONFLICT ("id") DO UPDATE SET "name"=EXCLUDED."name","parameters"=EXCLUDED."parameters","summary"=EXCLUDED."summary","updatedAt"=NOW() WHERE "LoanScenario"."userId"=$2 RETURNING "id"',
				[
					body.id,
					userId,
					body.name.trim(),
					JSON.stringify(body.parameters),
					JSON.stringify(body.summary),
				],
			);
			if (!saved) throw new HttpException("Cenário indisponível", 404);
			return { id: body.id };
		},
		{
			body: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
				name: t.String({ maxLength: 150, minLength: 1 }),
				parameters: t.Unknown(),
				summary: t.Unknown(),
			}),
			response: t.Object({ id: t.String() }),
		},
	)
	.delete(
		"/scenarios/:id",
		async ({ request, params }) => {
			const userId = await requireUserId(request);
			await executeStatement(
				db.sql.public.LoanScenario.delete()
					.where((fields, ops) =>
						ops.and(ops.eq(fields.id, params.id), ops.eq(fields.userId, userId)),
					)
					.build(),
			);
			return { success: true };
		},
		{ params: Params, response: t.Object({ success: t.Boolean() }) },
	)
	.get(
		"/:id/contract",
		async ({ params, request, set }) => {
			const cached = await cachedLoanBook(await requireViewContext(request), params.id);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return undefined as never;
			}
			return cached.value;
		},
		{ params: Params, response: LoanContractBookDTO },
	)
	.post(
		"/contracts",
		async ({ body, request }) => {
			const userId = await resolveCreateOwner(await requireUserId(request), {
				accountIds: [body.disbursementAccountId],
				ownerId: body.ownerId,
			});
			const context = await loanReferenceContext(businessNow().toISOString().slice(0, 10));
			return withRawTransaction(async () => {
				const book = await insertLoanBook(
					userId,
					body.institutionId ?? null,
					body.terms,
					body.description,
					context.reference,
					body,
				);
				if (body.paymentAccountId)
					await setLoanPaymentAccount(userId, book.loanId, body.paymentAccountId);
				if (body.debtPersonId)
					await setLoanDebtPerson(userId, book, body.debtPersonId, (owner, id) =>
						loadLoanBook(owner, id),
					);
				if (body.disbursementAccountId && body.disbursementTransactionId)
					throw new HttpException("Selecione apenas criar ou vincular crédito", 400);
				if (body.disbursementAccountId) {
					await assertBalanceAccountOwnership(body.disbursementAccountId, userId);
					const currency = (
						await assertFiatHolding(body.disbursementAccountId, body.terms.currency, userId)
					).assetCode;
					if (currency !== body.terms.currency)
						throw new HttpException("Crédito recebido exige conta na moeda do contrato", 400);
					const id = crypto.randomUUID();
					await executeStatement(
						db.sql.public.Transaction.insert([
							{
								amount: String(body.terms.principalAmount),
								bookingCurrency: currency,
								date: body.terms.startDate,
								description: "Crédito de empréstimo",
								destinationFinancialAccountId: body.disbursementAccountId,
								id,
								type: "INCOME",
								updatedAt: new Date(),
								userId,
							},
						]).build(),
					);
					book.disbursementTransactionId = id;
					await saveLoanBook(userId, book);
					await enqueueAccountYieldRecalculation(
						body.disbursementAccountId,
						new Date(`${body.terms.startDate}T00:00:00`),
						`transaction:${id}`,
					);
				}
				if (body.disbursementTransactionId) {
					const transaction = await queryFirst(
						db.sql.public.Transaction.select("id")
							.where((fields, ops) =>
								ops.and(
									ops.eq(fields.id, body.disbursementTransactionId!),
									ops.eq(fields.userId, userId),
									ops.eq(fields.type, "INCOME"),
									ops.eq(fields.bookingCurrency, body.terms.currency),
									ops.eq(fields.amount, String(body.terms.principalAmount)),
								),
							)
							.forUpdate()
							.build(),
					);
					if (!transaction) throw new HttpException("Crédito recebido incompatível", 400);
					const [linked] = await queryRaw(
						`SELECT "id" FROM "Loan" WHERE "contractBook"->>'disbursementTransactionId'=$1`,
						[transaction.id],
					);
					if (linked) throw new HttpException("Crédito já associado", 409);
					book.disbursementTransactionId = transaction.id;
					await saveLoanBook(userId, book);
				}
				return book;
			});
		},
		{
			body: t.Object({
				cashbackAccountId: t.Optional(t.Nullable(t.String({ maxLength: 36 }))),
				cashbackRate: t.Optional(t.Nullable(t.Number({ exclusiveMinimum: 0, maximum: 100 }))),
				/** Person who owes the contract cost, linked in the same transaction. */
				debtPersonId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				/** Whether monetary cashback lowers the linked debt; defaults to true. */
				deductCashbackFromDebt: t.Optional(t.Boolean()),
				description: t.Optional(t.String({ maxLength: 500 })),
				disbursementAccountId: t.Optional(t.String({ maxLength: 36 })),
				disbursementTransactionId: t.Optional(t.String({ maxLength: 36 })),
				institutionId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				ownerId: t.Optional(t.String({ maxLength: 36 })),
				paymentAccountId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				storeName: t.Optional(t.Nullable(t.String({ maxLength: 200 }))),
				tags: t.Optional(t.Array(t.String({ maxLength: 50 }), { maxItems: 20 })),
				terms: LoanContractTermsDTO,
				time: t.Optional(t.Nullable(t.String({ maxLength: 12 }))),
			}),
			response: LoanContractBookDTO,
		},
	)
	.patch(
		"/:id/contract",
		async ({ params, body, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			// The owner's calendar day: a UTC day ahead would reject operations dated today.
			const effectiveDate = await userFinancialDate(userId);
			const context = await loanReferenceContext(effectiveDate);
			return withRawTransaction(async () => {
				let book = await loadLoanBook(userId, params.id, true);
				if (book.revision !== body.expectedRevision)
					throw new HttpException("Contrato mudou; revise alterações", 409);
				if (!body.institutionId && book.institutionId)
					throw new HttpException("Informe a instituição do empréstimo", 400);
				if (body.terms) {
					if (
						book.receipts.length &&
						body.terms.currency !== activeLoanVersion(book).terms.currency
					)
						throw new HttpException("Moeda do histórico não pode mudar", 400);
					const remaining = outstandingLoanSchedule(book).reduce(
						(sum, row) => sum + row.principal,
						0,
					);
					const financed = body.terms.charges
						.filter(row => row.financed)
						.reduce((sum, row) => sum + row.amount, 0);
					if (
						book.receipts.length &&
						Math.abs(body.terms.principalAmount + financed - remaining) > 0.005
					)
						throw new HttpException(
							"Edição deve preservar principal restante; use renegociação",
							400,
						);
					civilDate(effectiveDate);
					if (effectiveDate < activeLoanVersion(book).effectiveDate)
						throw new HttpException("Alteração anterior ao histórico do contrato", 400);
				}
				// Written before the book so the linked debt is renamed by the same save.
				if (body.description !== undefined)
					await queryRaw('UPDATE "Loan" SET "description"=$1 WHERE "id"=$2 AND "userId"=$3', [
						body.description.trim() || null,
						params.id,
						userId,
					]);
				book.institutionId = body.institutionId;
				if (body.terms) {
					if (await loanIsBankSynced(userId, params.id)) {
						const locked = bankLoanLockedFieldChange(book, body.terms);
						if (locked)
							throw new HttpException(
								`Empréstimo sincronizado com o banco: ${locked} não pode ser alterado`,
								409,
							);
						if (bankLoanEditableTermsChanged(book, body.terms))
							book = editLoanContractTerms(book, body.terms, effectiveDate, context.reference);
					} else if (loanContractEditChanges(book, body.terms, context.reference)) {
						// The editor resends the conditions it was given; an unchanged save keeps the contract untouched.
						book = editLoanContractTerms(book, body.terms, effectiveDate, context.reference);
					}
				}
				await saveLoanBook(userId, book);
				if (body.paymentAccountId !== undefined)
					await setLoanPaymentAccount(userId, params.id, body.paymentAccountId);
				return book;
			});
		},
		{
			body: t.Object({
				/** Omitted keeps the current description; empty clears it. */
				description: t.Optional(t.String({ maxLength: 500 })),
				expectedRevision: t.Integer(),
				/** Null only for a contract that has none, such as a store's own credit line. */
				institutionId: t.Nullable(t.String({ maxLength: 36, minLength: 1 })),
				/** Omitted keeps the current account; null clears it. */
				paymentAccountId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				/** Omitted keeps the conditions and the history untouched, as in a settled contract. */
				terms: t.Optional(LoanContractTermsDTO),
			}),
			params: Params,
			response: LoanContractBookDTO,
		},
	)
	.patch(
		"/:id/purchase",
		async ({ params, body, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			assertLoanPurchaseInput({ time: body.time });
			await withRawTransaction(async () => {
				const book = await loadLoanBook(userId, params.id, true);
				// Without an institution the store is the creditor, so the lender follows its name.
				await queryRaw(
					'UPDATE "Loan" SET "lender"=CASE WHEN "institutionId" IS NULL AND "storeName" IS NOT NULL THEN COALESCE($1,"lender") ELSE "lender" END,"storeName"=$1,"time"=$2,"updatedAt"=now() WHERE "id"=$3 AND "userId"=$4',
					[body.storeName?.trim() || null, body.time || null, params.id, userId],
				);
				// The linked debt is named after the lender, and having a store drops its loan prefix.
				await syncLoanDebtEvent(userId, book, (owner, id) => loadLoanBook(owner, id));
				await replaceEntityTags({
					entityIds: [params.id],
					entityType: tagEntityType.loan,
					tags: body.tags ?? [],
					userId,
				});
			});
			return {
				storeName: body.storeName?.trim() || null,
				tags: body.tags ?? [],
				time: body.time || null,
			};
		},
		{
			body: t.Object({
				storeName: t.Nullable(t.String({ maxLength: 200 })),
				tags: t.Optional(t.Array(t.String({ maxLength: 50 }), { maxItems: 20 })),
				time: t.Nullable(t.String({ maxLength: 12 })),
			}),
			params: Params,
			response: t.Object({
				storeName: t.Nullable(t.String()),
				tags: t.Array(t.String()),
				time: t.Nullable(t.String()),
			}),
		},
	)
	.patch(
		"/:id/debt",
		async ({ params, body, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			return withRawTransaction(async () => {
				const book = await loadLoanBook(userId, params.id, true);
				return setLoanDebtPerson(
					userId,
					book,
					body.debtPersonId,
					(owner, id) => loadLoanBook(owner, id),
					{ deductCashbackFromDebt: body.deductCashbackFromDebt },
				);
			});
		},
		{
			body: t.Object({
				debtPersonId: t.Nullable(t.String({ maxLength: 36, minLength: 1 })),
				/** Omitted keeps the current choice; only applies while a debt is linked. */
				deductCashbackFromDebt: t.Optional(t.Boolean()),
			}),
			params: Params,
			response: t.Object({
				debtPersonId: t.Nullable(t.String()),
				deductCashbackFromDebt: t.Boolean(),
			}),
		},
	)
	.patch(
		"/:id/recurrence",
		async ({ params, body, request }) => {
			const actorId = await requireUserId(request);
			const backfilled = await withRawTransaction(() =>
				linkLoanRecurrence(actorId, params.id, body.recurrenceId, body.backfill),
			);
			return { backfilled, recurrenceId: body.recurrenceId };
		},
		{
			body: t.Object({
				backfill: t.Optional(t.Boolean()),
				recurrenceId: t.Nullable(t.String({ maxLength: 36, minLength: 1 })),
			}),
			params: Params,
			response: t.Object({ backfilled: t.Integer(), recurrenceId: t.Nullable(t.String()) }),
		},
	)
	.post(
		"/:id/restructure",
		async ({ params, body, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			const context = await loanReferenceContext(body.terms.startDate);
			return withRawTransaction(async () => {
				const book = await loadLoanBook(userId, params.id, true);
				const [previous] = await queryRaw<{ description: string | null }>(
					'SELECT "description" FROM "Loan" WHERE "id"=$1 AND "userId"=$2',
					[params.id, userId],
				);
				const created = await insertLoanBook(
					userId,
					body.institutionId,
					body.terms,
					previous?.description ?? undefined,
					context.reference,
				);
				const pair = restructureLoanContract(
					book,
					{ ...body, receiptId: crypto.randomUUID(), successorId: created.loanId },
					context.reference,
				);
				await saveLoanBook(userId, pair.source);
				await saveLoanBook(userId, pair.successor);
				await inheritLoanPaymentAccount(userId, params.id, created.loanId);
				return pair;
			});
		},
		{
			body: t.Object({
				expectedRevision: t.Integer(),
				institutionId: t.String({ maxLength: 36, minLength: 1 }),
				kind: t.Union([t.Literal("RENEGOTIATE"), t.Literal("PORTABILITY")]),
				settlementAmount: t.Number({ exclusiveMinimum: 0 }),
				terms: LoanContractTermsDTO,
			}),
			params: Params,
			response: t.Object({ source: LoanContractBookDTO, successor: LoanContractBookDTO }),
		},
	)

	.post(
		"/:id/simulate",
		async ({ params, body, request }) => {
			// The loan's own access decides, not the chosen view: a shared loan is simulated like it is paid.
			const actorId = await requireUserId(request);
			const { ownerId } = await requireVisibleOwner(
				"Loan",
				params.id,
				actorId,
				"Empréstimo não encontrado",
			);
			const book = structuredClone(
				(await cachedLoanBook(viewIncluding(ownView(actorId), ownerId), params.id)).value,
			);
			const context = await loanReferenceContext(businessNow().toISOString().slice(0, 10));
			return simulateLoanOperation(book, body, context.reference);
		},
		{ body: LoanSimulationInputDTO, params: Params, response: LoanSimulationReturn },
	)
	.post(
		"/:id/execute",
		async ({ params, body, request }) => {
			const actorId = await requireUserId(request);
			const userId = await requireEditableOwner("Loan", params.id, actorId);
			try {
				assertLoanQuoteAccepted(body.simulation, body.booking.acceptShortfall);
			} catch (error) {
				throw new HttpException((error as Error).message, 400);
			}
			const context = await loanReferenceContext(businessNow().toISOString().slice(0, 10));
			return withRawTransaction(async () => {
				const book = await loadLoanBook(userId, params.id, true);
				const payment = await booking(
					userId,
					activeLoanVersion(book).terms.currency,
					body.simulation.amount,
					body.simulation.input.date,
					body.booking,
					actorId,
				);
				const next = applyLoanSimulation(book, body.simulation, payment, context.reference);
				if (payment.accountId && payment.accountAmount !== null && payment.accountCurrency)
					attachTransactionToLatestReceipt(
						next,
						await createLoanPaymentTransaction({
							accountId: payment.accountId,
							amount: payment.accountAmount,
							currency: payment.accountCurrency,
							date: body.simulation.input.date,
							lender: await lenderName(userId, params.id),
							time: payment.time,
							userId,
						}),
					);
				await saveLoanBook(userId, next);
				return next;
			});
		},
		{
			body: t.Object({ booking: LoanBookingDTO, simulation: LoanSimulationReturn }),
			params: Params,
			response: LoanContractBookDTO,
		},
	)
	.post(
		"/:id/receipts",
		async ({ params, body, request }) => {
			const actorId = await requireUserId(request);
			const userId = await requireEditableOwner("Loan", params.id, actorId);
			const context = await loanReferenceContext(businessNow().toISOString().slice(0, 10));
			return withRawTransaction(async () => {
				const book = await loadLoanBook(userId, params.id, true);
				if (book.revision !== body.expectedRevision)
					throw new HttpException("Contrato mudou; revise pagamento", 400);
				const payment = await booking(
					userId,
					activeLoanVersion(book).terms.currency,
					body.amount,
					body.date,
					body.booking,
					actorId,
				);
				let next: ReturnType<typeof applyLoanSimulation>;
				try {
					const simulation = body.installmentIds
						? simulateLoanOperation(
								book,
								{
									date: body.date,
									installmentIds: body.installmentIds,
									mode: "SELECTED",
									quotedAmount: body.amount,
								},
								context.reference,
							)
						: simulateLoanAnticipationByAmount(
								book,
								{ amount: body.amount, date: body.date },
								context.reference,
							);
					next = applyLoanSimulation(book, simulation, payment, context.reference);
				} catch (error) {
					throw new HttpException((error as Error).message, 400);
				}
				if (payment.accountId && payment.accountAmount !== null && payment.accountCurrency)
					attachTransactionToLatestReceipt(
						next,
						await createLoanPaymentTransaction({
							accountId: payment.accountId,
							amount: payment.accountAmount,
							currency: payment.accountCurrency,
							date: body.date,
							lender: await lenderName(userId, params.id),
							time: payment.time,
							userId,
						}),
					);
				await saveLoanBook(userId, next);
				return next;
			});
		},
		{
			body: t.Object({
				amount: t.Number({ exclusiveMinimum: 0 }),
				booking: LoanBookingDTO,
				date: t.String(),
				expectedRevision: t.Integer(),
				installmentIds: t.Optional(t.Array(t.String())),
			}),
			params: Params,
			response: LoanContractBookDTO,
		},
	)
	.post(
		"/:id/associate-transaction",
		async ({ params, body, request }) => {
			const actorId = await requireUserId(request);
			const userId = await requireEditableOwner(
				"Loan",
				params.id,
				actorId,
				"Empréstimo não encontrado",
			);
			// A recipient can only allocate an expense of the owner that they may edit.
			if (userId !== actorId)
				await requireEditableOwner(
					"Transaction",
					body.transactionId,
					actorId,
					"Lançamento não encontrado",
				);
			const context = await loanReferenceContext(businessNow().toISOString().slice(0, 10));
			return withRawTransaction(() =>
				associateTransactionWithLoan(
					userId,
					params.id,
					body.transactionId,
					body.expectedRevision,
					body.mode ?? "BACK",
					context.reference,
				),
			);
		},
		{
			body: t.Object({
				expectedRevision: t.Integer(),
				mode: t.Optional(t.Union([t.Literal("FRONT"), t.Literal("BACK")])),
				transactionId: t.String({ maxLength: 36, minLength: 1 }),
			}),
			params: Params,
			response: LoanContractBookDTO,
		},
	)
	.delete(
		"/:id/receipts/:receiptId",
		async ({ params, query, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			return withRawTransaction(async () => {
				const [expense] = await queryRaw(
					'SELECT 1 FROM "LoanPayment" WHERE "id"=$1 AND "transactionId" IS NOT NULL',
					[params.receiptId],
				);
				if (expense) throw new HttpException("Exclua a transação deste pagamento", 409);
				return removeLoanPayment(userId, params.id, params.receiptId, query.expectedRevision);
			});
		},
		{
			params: t.Object({ ...Params.properties, receiptId: t.String({ maxLength: 36, minLength: 1 }) }),
			query: t.Object({ expectedRevision: t.Integer() }),
			response: LoanContractBookDTO,
		},
	)
	.delete(
		"/:id",
		async ({ params, request }) => {
			const userId = await requireEditableOwner("Loan", params.id, await requireUserId(request));
			return withRawTransaction(() => deleteLoan(userId, params.id));
		},
		{
			params: Params,
			response: t.Object({ deleted: t.Array(t.String()) }),
		},
	);
