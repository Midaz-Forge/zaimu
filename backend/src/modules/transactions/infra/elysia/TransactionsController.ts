import { convertFixedSplitAtDate, isCryptoAsset } from "@zaimu/finance/money";
import { businessNow } from "@zaimu/finance/time-zone";
import { TransactionMoneyError } from "@zaimu/finance/transaction-money";
import Elysia, { t } from "elysia";
import {
	assertBalanceAccountOwnership,
	assertCreditCardOwnership,
	assertDirectOwnership,
	isPointsAccount,
	requireUserId,
} from "~/modules/auth";
import { recordViewOf, requireEditableOwner, resolveCreateOwner } from "~/modules/auth/ownership";
import { requireViewContext, type ViewContext } from "~/modules/auth/view-context";
import { recalculateStatementPayments } from "~/modules/creditCards/application/statement-payments";
import {
	creditCardCurrency,
	financialAccountCurrency,
	resolveAssetFinancialMoney,
	resolveAssetTransactionMoneySides,
} from "~/modules/currencies/application/financial-money";
import { ensureCurrencyRates } from "~/modules/currencies/infra/currency-exchange";
import {
	deleteCreatorDebtEventForTransaction,
	getDebtSplitInput,
	getDebtSplitReturn,
	linkTransactionToDebt,
	syncTransactionDebtEvent,
} from "~/modules/debts/application";
import { DebtSplitInputDTO } from "~/modules/debts/infra/elysia/DebtSplitsDTO";
import {
	deletePaymentOfTransaction,
	followPaymentTransaction,
	followSourceTransactionDate,
} from "~/modules/loans/application/loan-payment-transactions";
import { materializeRecurrence } from "~/modules/recurring/application/recurrences";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { addCashbackPrograms } from "~/modules/rewards/application/cashback-actions";
import { getPointsRedemption, savePointsRedemption } from "~/modules/rewards/application/points-redemptions";
import { refreshCashback } from "~/modules/rewards/application/reconcile-cashback";
import { assertVisibleRewardsProgram } from "~/modules/rewards/application/rewards-programs";
import {
	assertPointsRedemption,
	type NormalizedPointsRedemption,
	type PointsRedemptionInput,
} from "~/modules/rewards/domain/points-redemption";
import { CashbackProgramsDTO } from "~/modules/rewards/infra/CashbackRewardsDTO";
import {
	accessSql,
	accountScopeSql,
	movementScopeSql,
	scopeValues,
	viewCacheParameters,
} from "~/modules/sharing/application/shared-scope";
import { resolveStore } from "~/modules/stores/application/resolve-store";
import { applyAccountRestriction } from "~/modules/stores/application/restricted-store";
import {
	getTagsByEntity,
	normalizeTags,
	replaceEntityTags,
	tagEntityType,
} from "~/modules/tags/application/tag-assignments";
import { TagList, TagText } from "~/modules/tags/infra/elysia/TagsDTO";
import {
	areTransferSuggestionPairTimesCompatible,
	areTransferSuggestionTimesCompatible,
} from "~/modules/transaction-imports/domain/transfer-suggestions";
import {
	assignAwaitingTransfer,
	createAwaitingRow,
	listAwaitingTransfers,
	mergeAwaitingTransfer,
	requireContact,
} from "~/modules/transactions/application/contact-transfers";
import {
	assertDebtNotOnCounterpart,
	copyTransactionTags,
	counterpartRowOf,
	crossOwnerTransferOwners,
	editableCounterpart,
	linkedDebtSource,
	mirrorTransferEdit,
	splitTransferRows,
} from "~/modules/transactions/application/cross-owner-transfer";
import { updateDebtShareMirror } from "~/modules/transactions/application/debt-share-mirror";
import { listTransactionsPage } from "~/modules/transactions/application/list-transactions-page";
import {
	getImportedTransactionIds,
	getRejectedTransferPairs,
} from "~/modules/transactions/application/saved-transfer-suggestions";
import {
	releaseSeparatedHistory,
	restoreSeparatedHistory,
} from "~/modules/transactions/application/separated-history";
import {
	resolveAssetKind,
	resolveTransactionNetworks,
	type TransactionKind,
} from "~/modules/transactions/application/transaction-networks";
import { transferCandidatePairs } from "~/modules/transactions/application/transfer-candidate-pairs";
import { type AccountSide, debtTypeOf, resolveContactEdit } from "~/modules/transactions/domain/contact-link";
import { HttpException } from "~/shared/errors";
import { distributedCache } from "~/shared/infra/cache";
import { rejectLegacyFinancialFields } from "~/shared/infra/elysia/strict-json-body";
import {
	db,
	executeStatement,
	nullableNumeric,
	numeric,
	queryFirst,
	queryRaw,
	queryRows,
	withRawTransaction,
	withTransaction,
} from "~/shared/infra/sql";

const NetworkIdDTO = t.String({ maxLength: 36, minLength: 1 });
const AssetCodeDTO = t.String({ pattern: "^[A-Za-z0-9]{2,12}$" });
const AssetAmountDTO = t.String({ pattern: "^\\d{1,20}(\\.\\d{1,18})?$" });
const AssetFeeDTO = t.Object({
	amount: AssetAmountDTO,
	assetCode: t.Optional(AssetCodeDTO),
	name: t.String({ maxLength: 100, minLength: 1 }),
	/** Required when the fee is paid in a crypto asset: the network of the origin holding it debits. */
	networkId: t.Optional(t.Nullable(NetworkIdDTO)),
	type: t.Union([t.Literal("FIXED"), t.Literal("PERCENTAGE")]),
});
const PointsRedemptionBody = t.Object({
	kind: t.Union([t.Literal("BILL_PAYMENT"), t.Literal("CASH"), t.Literal("MILES"), t.Literal("PRODUCT")]),
	programId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
	receivedUnits: t.Optional(t.Nullable(AssetAmountDTO)),
	referenceAmount: t.Optional(t.Nullable(t.String({ pattern: "^\\d{1,20}(\\.\\d{1,6})?$" }))),
	referenceCurrency: t.Optional(t.Nullable(t.String({ pattern: "^[A-Z]{3}$" }))),
});
async function redemptionAccount(accountId?: null | string) {
	if (!accountId) return null;
	const [row] = await queryRaw<{ type: string; rewardsKind: string | null }>(
		`SELECT a.type, r.kind AS "rewardsKind" FROM "FinancialAccount" a LEFT JOIN "RewardsAccount" r ON r."financialAccountId"=a.id WHERE a.id=$1`,
		[accountId],
	);
	return row ?? null;
}
const transactionColumns = [
	"id",
	"amount",
	"currency",
	"bookingCurrency",
	"destinationAmount",
	"destinationCurrency",
	"paymentAmount",
	"paymentCurrency",
	"conversionSource",
	"originalAmount",
	"fees",
	"exchangeRate",
	"date",
	"time",
	"description",
	"storeName",
	"isHidden",
	"type",
	"awaitingAccountSide",
	"counterpartFinancialAccountId",
	"counterpartTransactionId",
	"counterpartUserId",
	"createdByUserId",
	"linkedByUserId",
	"paymentCreditCardId",
	"recurrenceId",
	"recurrenceOccurrenceDate",
	"originFinancialAccountId",
	"destinationFinancialAccountId",
	"originNetworkId",
	"destinationNetworkId",
	"createdAt",
	"updatedAt",
] as const;

/** Account and network that book the principal: the destination for income or when there is no origin. */
function bookingSide(side: {
	destinationAccountId?: string | null;
	destinationNetworkId?: string | null;
	originAccountId?: string | null;
	originNetworkId?: string | null;
	type: string;
}) {
	const onDestination = side.type === "INCOME" || !side.originAccountId;
	return onDestination
		? { accountId: side.destinationAccountId, networkId: side.destinationNetworkId }
		: { accountId: side.originAccountId, networkId: side.originNetworkId };
}

/** Date-only columns arrive as `YYYY-MM-DD`; the API contract keeps serializing them as UTC-midnight instants. */
const withDateInstants = <Row extends { date: string; recurrenceOccurrenceDate: string | null }>(
	row: Row,
) => ({
	...row,
	date: new Date(`${row.date}T00:00:00Z`),
	recurrenceOccurrenceDate: row.recurrenceOccurrenceDate
		? new Date(`${row.recurrenceOccurrenceDate}T00:00:00Z`)
		: null,
});

const TransactionFilterType = t.Union([
	t.Literal("INCOME"),
	t.Literal("EXPENSE"),
	t.Literal("TRANSFER"),
	t.Literal("REFUND"),
]);
const TransactionType = t.Union([t.Literal("INCOME"), t.Literal("EXPENSE"), t.Literal("TRANSFER")]);
const TransactionSource = t.Union([
	t.Literal("CREDIT_CARD"),
	t.Literal("FINANCIAL_ACCOUNT"),
	t.Literal("LOAN"),
]);
const TransactionVisibility = t.Union([t.Literal("hidden"), t.Literal("visible")]);
const AwaitingTransferReturn = t.Object({
	amount: t.String(),
	/** Entries of the user that may already be this movement. */
	candidates: t.Array(
		t.Object({
			accountId: t.String(),
			accountName: t.Nullable(t.String()),
			date: t.String(),
			description: t.Nullable(t.String()),
			id: t.String(),
		}),
	),
	currency: t.String(),
	date: t.String(),
	description: t.Nullable(t.String()),
	id: t.String(),
	personImage: t.Nullable(t.String()),
	personName: t.Nullable(t.String()),
	/** Side of the transfer the user still has to fill. */
	side: t.Union([t.Literal("DESTINATION"), t.Literal("ORIGIN")]),
	time: t.Nullable(t.String()),
});
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

function resolveTransactionTime(value: string | null | undefined): string | null {
	if (value === null) return null;
	if (value !== undefined) {
		if (!timePattern.test(value)) throw new HttpException("Informe um horário válido", 400);
		return value;
	}
	return businessNow().toTimeString().slice(0, 5);
}

const hiddenAccountName = "Conta não compartilhada";
const scopeParams = { actor: "$1", owners: "$2" };

/** Ids (among `ids`) of rows the view can see, evaluated by the shared-scope SQL fragments. */
async function visibleIds(view: ViewContext, table: "FinancialAccount" | "Transaction", ids: string[]) {
	if (!ids.length) return new Set<string>();
	const scope = {
		FinancialAccount: accountScopeSql,
		Transaction: (v: ViewContext, alias: string, params: typeof scopeParams) =>
			movementScopeSql(v, alias, params, "TRANSACTION"),
	}[table];
	const rows = await queryRaw<{ id: string }>(
		`SELECT scoped."id" FROM "${table}" scoped WHERE scoped."id"=ANY($3::varchar[]) AND ${scope(view, "scoped", scopeParams)}`,
		[...scopeValues(view), ids],
	);
	return new Set(rows.map(row => row.id));
}

async function assertVisible(view: ViewContext, table: "FinancialAccount" | "Transaction", id: string) {
	if (!(await visibleIds(view, table, [id])).has(id))
		throw new HttpException("Recurso não encontrado", 404);
}

async function isLoanDisbursement(transactionId: string) {
	const [row] = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "Loan" WHERE "contractBook"->>'disbursementTransactionId'=$1 LIMIT 1`,
		[transactionId],
	);
	return Boolean(row);
}

/** Fields of a loan's disbursement credit that the contract owns. */
const loanControlledFields = [
	"amount",
	"bookingCurrency",
	"currency",
	"date",
	"debtSplit",
	"destinationAmount",
	"destinationCurrency",
	"destinationFinancialAccountId",
	"fees",
	"originFinancialAccountId",
	"paymentAmount",
	"paymentCreditCardId",
	"type",
] as const;

async function refreshCardPayments(cardIds: string[]) {
	await withTransaction(transaction => recalculateStatementPayments(transaction, cardIds));
}

async function resolveSides(...args: Parameters<typeof resolveAssetTransactionMoneySides>) {
	try {
		return await resolveAssetTransactionMoneySides(...args);
	} catch (error) {
		if (error instanceof TransactionMoneyError) throw new HttpException(error.message, 400);
		throw error;
	}
}

async function areSavedTransferTimesCompatible(
	left: { date: Date | string; id: string; time: string | null },
	right: { date: Date | string; id: string; time: string | null },
) {
	if (areTransferSuggestionTimesCompatible(left, right)) return true;
	if (!areTransferSuggestionPairTimesCompatible(left, right)) return false;
	return (await getImportedTransactionIds([left.id, right.id])).size === 2;
}

export const TransactionsController = new Elysia({
	detail: { tags: ["Transactions"] },
	prefix: "/transactions",
})
	.onTransform(({ body }) => {
		rejectLegacyFinancialFields(body);
	})
	.post(
		"/:id/transfer-suggestions/:counterpartId/accept",
		async ({ params, request }) => {
			const actor = await requireUserId(request);
			const [ownerId, counterpartOwnerId] = await Promise.all([
				requireEditableOwner("Transaction", params.id, actor, "Transação não encontrada"),
				requireEditableOwner("Transaction", params.counterpartId, actor, "Transação não encontrada"),
			]);
			const crossOwner = ownerId !== counterpartOwnerId;
			const transactions = await queryRows(
				db.sql.public.Transaction.select(...transactionColumns)
					.where((fields, functions) => functions.in(fields.id, [params.id, params.counterpartId]))
					.build(),
			);
			if (transactions.length !== 2)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const [left, right] = transactions;
			if (
				!(await areSavedTransferTimesCompatible(left, right)) ||
				Number(left.amount) !== Number(right.amount) ||
				!(
					(left.type === "EXPENSE" && right.type === "INCOME") ||
					(left.type === "INCOME" && right.type === "EXPENSE")
				)
			)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const outgoing = left.type === "EXPENSE" ? left : right;
			const incoming = left.type === "INCOME" ? left : right;
			const outgoingAccountId = outgoing.originFinancialAccountId;
			const incomingAccountId = incoming.destinationFinancialAccountId;
			if (!outgoingAccountId || !incomingAccountId || outgoingAccountId === incomingAccountId)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const references = await queryRows(
				db.sql.public.TransactionExternalReference.select(
					"externalId",
					"financialAccountId",
					"transactionId",
				)
					.where((fields, functions) => functions.in(fields.transactionId, [left.id, right.id]))
					.build(),
			);
			const retained = left.createdAt <= right.createdAt ? left : right;
			const removed = retained.id === left.id ? right : left;
			// Across two people a transfer cannot be one row: each keeps a one-sided transfer on their own
			// account that remembers the other person's account, so it survives losing access to it.
			if (crossOwner) {
				await withTransaction(async transaction => {
					await releaseSeparatedHistory([outgoing.id, incoming.id]);
					await transaction.executeStatement(
						transaction.db.sql.public.Transaction.update({
							counterpartFinancialAccountId: incomingAccountId,
							counterpartTransactionId: incoming.id,
							description: null,
							destinationFinancialAccountId: null,
							linkedByUserId: actor,
							paymentCreditCardId: null,
							storeName: null,
							type: "TRANSFER",
							updatedAt: new Date(),
						})
							.where((fields, functions) => functions.eq(fields.id, outgoing.id))
							.build(),
					);
					await transaction.executeStatement(
						transaction.db.sql.public.Transaction.update({
							counterpartFinancialAccountId: outgoingAccountId,
							counterpartTransactionId: outgoing.id,
							description: null,
							linkedByUserId: actor,
							originFinancialAccountId: null,
							paymentCreditCardId: null,
							storeName: null,
							type: "TRANSFER",
							updatedAt: new Date(),
						})
							.where((fields, functions) => functions.eq(fields.id, incoming.id))
							.build(),
					);
				});
			} else
				await withTransaction(async transaction => {
					await releaseSeparatedHistory([retained.id, removed.id]);
					await transaction.executeStatement(
						transaction.db.sql.public.TagAssignment.delete()
							.where((fields, functions) =>
								functions.and(
									functions.eq(fields.entityType, tagEntityType.transaction),
									functions.eq(fields.entityId, retained.id),
								),
							)
							.build(),
					);
					await transaction.executeStatement(
						transaction.db.sql.public.Transaction.delete()
							.where((fields, functions) => functions.eq(fields.id, removed.id))
							.build(),
					);
					await transaction.executeStatement(
						transaction.db.sql.public.Transaction.update({
							description: null,
							destinationFinancialAccountId: incomingAccountId,
							originFinancialAccountId: outgoingAccountId,
							paymentCreditCardId: null,
							storeName: null,
							type: "TRANSFER",
							updatedAt: new Date(),
						})
							.where((fields, functions) => functions.eq(fields.id, retained.id))
							.build(),
					);
					const removedReferences = references.filter(
						reference => reference.transactionId === removed.id,
					);
					if (removedReferences.length)
						await transaction.executeStatement(
							transaction.db.sql.public.TransactionExternalReference.insert(
								removedReferences.map(reference => ({
									externalId: reference.externalId,
									financialAccountId: reference.financialAccountId,
									transactionId: retained.id,
								})),
							).build(),
						);
				});
			const changedCards = [
				...new Set(
					[left.paymentCreditCardId, right.paymentCreditCardId].filter((id): id is string =>
						Boolean(id),
					),
				),
			];
			if (changedCards.length) await refreshCardPayments(changedCards);
			const recalculationDate = new Date(left.date) < new Date(right.date) ? left.date : right.date;
			for (const accountId of [outgoingAccountId, incomingAccountId])
				await enqueueAccountYieldRecalculation(
					accountId,
					new Date(recalculationDate),
					`transfer-suggestion:${retained.id}`,
				);
			return { success: true };
		},
		{
			detail: { operationId: "postTransactionsByIdTransferSuggestionsByCounterpartIdAccept" },
			params: t.Object({
				counterpartId: t.String({ maxLength: 36, minLength: 1 }),
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	)
	.get("/contact-transfers", async ({ request }) => listAwaitingTransfers(await requireUserId(request)), {
		detail: { operationId: "getTransactionsContactTransfers" },
		response: t.Array(AwaitingTransferReturn),
	})
	.post(
		"/:id/contact-transfer",
		async ({ body, params, request }) => {
			const userId = await requireUserId(request);
			if (Boolean(body.financialAccountId) === Boolean(body.transactionId))
				throw new HttpException("Informe a conta ou o lançamento desta transferência", 400);
			if (body.financialAccountId)
				await assignAwaitingTransfer(userId, params.id, body.financialAccountId);
			else await mergeAwaitingTransfer(userId, params.id, body.transactionId!);
			return { success: true as const };
		},
		{
			body: t.Object({
				/** Account the money left or entered. */
				financialAccountId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				/** Entry already recorded for this same movement; it is absorbed by the transfer. */
				transactionId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
			}),
			detail: { operationId: "postTransactionsByIdContactTransfer" },
			params: t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) }),
			response: t.Object({ success: t.Literal(true) }),
		},
	)
	.get(
		"/transfer-suggestions",
		async ({ request, set }) => {
			const view = await requireViewContext(request);
			const userId = view.actorId;
			const cached = await distributedCache.remember(
				userId,
				"transactions:list",
				viewCacheParameters(view, { view: "transfer-suggestions" }),
				async () => {
					const [transactions, rejectedPairs] = await Promise.all([
						queryRows(
							db.sql.public.Transaction.innerJoin(
								db.sql.public.FinancialAccount,
								(fields, functions) =>
									functions.or(
										functions.and(
											functions.eq(fields.Transaction.type, "EXPENSE"),
											functions.eq(
												fields.Transaction.originFinancialAccountId,
												fields.FinancialAccount.id,
											),
										),
										functions.and(
											functions.eq(fields.Transaction.type, "INCOME"),
											functions.eq(
												fields.Transaction.destinationFinancialAccountId,
												fields.FinancialAccount.id,
											),
										),
									),
							)
								.outerLeftJoin(db.sql.public.FinancialInstitution, (fields, functions) =>
									functions.eq(
										fields.FinancialAccount.institutionId,
										fields.FinancialInstitution.id,
									),
								)
								.select((fields, functions) => ({
									accountName:
										functions.raw`COALESCE(${fields.FinancialAccount.name}, ${fields.FinancialInstitution.name})`.returns(
											"sql/varchar@1",
										),
									accountType: fields.FinancialAccount.type,
									amount: fields.Transaction.amount,
									bookingCurrency: fields.Transaction.bookingCurrency,
									createdAt: fields.Transaction.createdAt,
									date: fields.Transaction.date,
									description: fields.Transaction.description,
									destinationFinancialAccountId:
										fields.Transaction.destinationFinancialAccountId,
									id: fields.Transaction.id,
									isHidden: fields.Transaction.isHidden,
									originFinancialAccountId: fields.Transaction.originFinancialAccountId,
									storeName: fields.Transaction.storeName,
									time: fields.Transaction.time,
									type: fields.Transaction.type,
								}))
								.where((fields, functions) =>
									functions.and(
										functions.in(fields.FinancialAccount.userId, view.ownerIds),
										// Same pattern as transferSuggestionTimeSeconds: rows without a valid time only pair when imported.
										functions.raw`(${fields.Transaction.time}::text ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' OR EXISTS (SELECT 1 FROM "TransactionExternalReference" r WHERE r."transactionId"=${fields.Transaction.id}))`.returns(
											"pg/bool@1",
										),
										// Non 3-letter codes are always crypto; registered 3-letter ones are still filtered below.
										functions.raw`UPPER(TRIM(${fields.Transaction.bookingCurrency})) ~ '^[A-Z]{3}$'`.returns(
											"pg/bool@1",
										),
									),
								)
								.build(),
						),
						getRejectedTransferPairs(userId),
					]);
					const [visibleTransactions, visibleAccounts] = view.includeShared
						? await Promise.all([
								visibleIds(
									view,
									"Transaction",
									transactions.map(transaction => transaction.id),
								),
								visibleIds(
									view,
									"FinancialAccount",
									transactions.flatMap(transaction => {
										const id =
											transaction.type === "INCOME"
												? transaction.destinationFinancialAccountId
												: transaction.originFinancialAccountId;
										return id ? [id] : [];
									}),
								),
							])
						: [null, null];
					const candidates = transactions
						.filter(
							transaction =>
								!isCryptoAsset(transaction.bookingCurrency) &&
								(!visibleTransactions || visibleTransactions.has(transaction.id)),
						)
						.map(({ accountName: rawAccountName, ...transaction }) => {
							const accountId =
								transaction.type === "INCOME"
									? transaction.destinationFinancialAccountId
									: transaction.originFinancialAccountId;
							const accountName =
								!visibleAccounts || (accountId && visibleAccounts.has(accountId))
									? rawAccountName
									: hiddenAccountName;
							return { ...transaction, accountName };
						})
						.map(transaction => ({
							...transaction,
							amount: Number(transaction.amount),
							destinationAccountType:
								transaction.type === "INCOME" ? transaction.accountType : null,
							destinationName: transaction.type === "INCOME" ? transaction.accountName : null,
							originAccountType:
								transaction.type === "EXPENSE" ? transaction.accountType : null,
							originName: transaction.type === "EXPENSE" ? transaction.accountName : null,
							source: "FINANCIAL_ACCOUNT" as const,
						}));
					const importedIds = await getImportedTransactionIds(
						candidates.map(candidate => candidate.id),
					);
					return transferCandidatePairs(candidates, rejectedPairs, importedIds);
				},
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return undefined;
			}
			return cached.value;
		},
		{ detail: { operationId: "getTransactionsTransferSuggestions" } },
	)
	.post(
		"/:id/transfer-suggestions/:counterpartId/reject",
		async ({ params, request }) => {
			const actor = await requireUserId(request);
			const [ownerId, counterpartOwnerId] = await Promise.all([
				requireEditableOwner("Transaction", params.id, actor, "Transação não encontrada"),
				requireEditableOwner("Transaction", params.counterpartId, actor, "Transação não encontrada"),
			]);
			if (ownerId !== counterpartOwnerId)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const transactions = await queryRows(
				db.sql.public.Transaction.select(...transactionColumns)
					.where((fields, functions) => functions.in(fields.id, [params.id, params.counterpartId]))
					.build(),
			);
			if (transactions.length !== 2)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const [left, right] = transactions;
			if (
				!(await areSavedTransferTimesCompatible(left, right)) ||
				Number(left.amount) !== Number(right.amount) ||
				!(
					(left.type === "EXPENSE" && right.type === "INCOME") ||
					(left.type === "INCOME" && right.type === "EXPENSE")
				)
			)
				throw new HttpException("Sugestão de transferência não encontrada", 404);
			const [firstTransactionId, secondTransactionId] = [left.id, right.id].sort();
			const existing = await queryFirst(
				db.sql.public.TransactionTransferSuggestionRejection.select("id")
					.where((fields, functions) =>
						functions.and(
							functions.eq(fields.userId, ownerId),
							functions.eq(fields.firstTransactionId, firstTransactionId),
							functions.eq(fields.secondTransactionId, secondTransactionId),
						),
					)
					.limit(1)
					.build(),
			);
			if (!existing)
				await executeStatement(
					db.sql.public.TransactionTransferSuggestionRejection.insert([
						{ firstTransactionId, secondTransactionId, userId: ownerId },
					]).build(),
				);
			return { success: true };
		},
		{
			detail: { operationId: "postTransactionsByIdTransferSuggestionsByCounterpartIdReject" },
			params: t.Object({
				counterpartId: t.String({ maxLength: 36, minLength: 1 }),
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	)
	.get(
		"/",
		async ({ query, request, set }) => {
			const view = await requireViewContext(request);
			const userId = view.actorId;
			const cached = await distributedCache.remember(
				userId,
				"transactions:list",
				viewCacheParameters(view, { format: 10, ...query }),
				async () => {
					// The statement of a shared account follows the access to it, whatever view is chosen.
					const scope = query.financialAccountId
						? await recordViewOf(view, "FinancialAccount", query.financialAccountId)
						: view;
					if (query.financialAccountId)
						await (scope.includeShared
							? assertVisible(scope, "FinancialAccount", query.financialAccountId)
							: assertDirectOwnership("FinancialAccount", query.financialAccountId, userId));
					return listTransactionsPage(
						userId,
						{ ...query, tag: normalizeTags([query.tag ?? ""])[0] },
						scope,
					);
				},
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return null;
			}
			return cached.value;
		},
		{
			detail: { operationId: "getTransactions", tags: ["Transactions"] },
			query: t.Object({
				cursor: t.Optional(t.String({ maxLength: 2048, minLength: 1 })),
				endDate: t.Optional(t.String()),
				financialAccountId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
				search: t.Optional(t.String({ maxLength: 200 })),
				source: t.Optional(TransactionSource),
				startDate: t.Optional(t.String()),
				tag: t.Optional(TagText),
				type: t.Optional(TransactionFilterType),
				visibility: t.Optional(TransactionVisibility),
			}),
		},
	)
	.get(
		"/:id",
		async ({ params, request, set }) => {
			const view = await requireViewContext(request);
			const userId = view.actorId;
			const cached = await distributedCache.remember(
				userId,
				`transactions:detail:${params.id}`,
				viewCacheParameters(view, { format: 7 }),
				async () => {
					const findIn = async (scope: ViewContext) =>
						(
							await queryRaw<{ access: "EDIT" | "OWNER" | "VIEW"; ownerId: string }>(
								`SELECT t."userId" AS "ownerId", ${accessSql("t", "Transaction", scopeParams)} AS "access" FROM "Transaction" t WHERE t."id"=$3 AND ${movementScopeSql(scope, "t", scopeParams, "TRANSACTION")}`,
								[...scopeValues(scope), params.id],
							)
						)[0];
					// A record reached directly opens whatever view is chosen; only a miss costs the extra lookup.
					let scoped = await findIn(view);
					if (!scoped) {
						const widened = await recordViewOf(view, "Transaction", params.id);
						if (widened !== view) scoped = await findIn(widened);
					}
					const transaction = scoped
						? await queryFirst(
								db.sql.public.Transaction.select(...transactionColumns)
									.where((f, fn) => fn.eq(f.id, params.id))
									.limit(1)
									.build(),
							)
						: undefined;
					if (!transaction || !scoped) throw new HttpException("Transaction not found", 404);
					await ensureCurrencyRates(
						transaction.date,
						transaction.currency,
						// Crypto sides are denominated in the booked asset itself; reads never declare holdings.
						transaction.originNetworkId || transaction.destinationNetworkId
							? transaction.bookingCurrency
							: await financialAccountCurrency(
									(transaction.type === "INCOME"
										? transaction.destinationFinancialAccountId
										: transaction.originFinancialAccountId) ??
										transaction.destinationFinancialAccountId,
									transaction.bookingCurrency,
								),
					);
					const [tagsByTransaction, debt] = await Promise.all([
						getTagsByEntity(tagEntityType.transaction, [transaction.id]),
						transactionDebt(userId, transaction),
					]);
					const tags = tagsByTransaction.get(transaction.id) ?? [];
					return {
						...withDateInstants(transaction),
						access: scoped.access,
						...debt,
						ownerId: scoped.ownerId,
						tags,
					};
				},
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return null;
			}
			return cached.value;
		},
		{
			detail: { operationId: "getTransactionsById", tags: ["Transactions"] },
			params: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	)
	.get(
		"/:id/history",
		async ({ params, request }) => {
			const view = await requireViewContext(request);
			if (!(await visibleIds(view, "Transaction", [params.id])).has(params.id))
				await assertVisible(
					await recordViewOf(view, "Transaction", params.id),
					"Transaction",
					params.id,
				);
			const history = await queryRows(
				db.sql.public.TransactionHistory.select(
					"id",
					"transactionId",
					"field",
					"oldValue",
					"newValue",
					"changedAt",
				)
					.where((f, fn) => fn.eq(f.transactionId, params.id))
					.orderBy("changedAt", { direction: "desc" })
					.build(),
			);

			return history;
		},
		{
			detail: { operationId: "getTransactionsByIdHistory", tags: ["Transactions"] },
			params: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	)
	.patch(
		"/debt-shares/:eventId",
		async ({ body, params, request }) => {
			const actorId = await requireUserId(request);
			await updateDebtShareMirror({
				actorId,
				eventId: params.eventId,
				financialAccountId: body.financialAccountId,
				tags: body.tags,
			});
			return { success: true as const };
		},
		{
			body: t.Object({
				/** The viewer's own balance account for their share (origin when they owe, destination when owed). */
				financialAccountId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				tags: t.Optional(TagList),
			}),
			detail: { operationId: "patchTransactionsDebtSharesByEventId", tags: ["Transactions"] },
			params: t.Object({ eventId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: t.Object({ success: t.Literal(true) }),
		},
	)
	.post(
		"/",
		async ({ body, request }) => {
			const actor = await requireUserId(request);
			// The owner follows the accounts, card and recurrence the transaction points at.
			// A transfer between two people is stored as two linked one-sided rows, one per owner.
			const crossOwners =
				body.type === "TRANSFER" &&
				body.originFinancialAccountId &&
				body.destinationFinancialAccountId
					? await crossOwnerTransferOwners(
							actor,
							body.originFinancialAccountId,
							body.destinationFinancialAccountId,
						)
					: null;
			if (crossOwners && (body.paymentCreditCardId || body.recurrenceId || body.matchDebtEventId))
				throw new HttpException(
					"Transferências entre pessoas não aceitam cartão, recorrência nem conciliação de dívida",
					400,
				);
			const userId = crossOwners
				? crossOwners.originOwnerId
				: await resolveCreateOwner(actor, {
						accountIds: [body.originFinancialAccountId, body.destinationFinancialAccountId],
						creditCardId: body.paymentCreditCardId,
						recurrenceId: body.recurrenceId,
					});
			if (userId !== actor && body.matchDebtEventId)
				throw new HttpException("Conciliações de dívida só podem ser feitas pelo dono", 403);
			const contactSide: AccountSide = body.originFinancialAccountId ? "ORIGIN" : "DESTINATION";
			if (body.contactUserId) {
				if (
					body.type !== "TRANSFER" ||
					Boolean(body.originFinancialAccountId) === Boolean(body.destinationFinancialAccountId)
				)
					throw new HttpException(
						"Uma transferência com outra pessoa tem somente uma conta sua",
						400,
					);
				await assertContactTransfer(actor, {
					accountId: body.originFinancialAccountId ?? body.destinationFinancialAccountId,
					ownerId: userId,
					personId: body.contactUserId,
					restricted: Boolean(
						body.paymentCreditCardId || body.recurrenceId || body.matchDebtEventId,
					),
				});
			}
			if (
				body.cashback?.length &&
				(userId !== actor || (body.type ?? "EXPENSE") !== "EXPENSE" || body.paymentCreditCardId)
			)
				throw new HttpException(
					"Cashback de programa só pode ser informado em compras próprias",
					400,
				);
			if (body.paymentCreditCardId) {
				if ((body.type ?? "EXPENSE") !== "EXPENSE")
					throw new HttpException("Apenas saídas podem pagar um cartão", 400);
				await assertCreditCardOwnership(body.paymentCreditCardId, actor);
			}
			if (body.recurrenceId) await assertDirectOwnership("Recurrence", body.recurrenceId, actor);
			let originFinancialAccountId = body.originFinancialAccountId;
			let inheritedPaymentAccount = false;
			let inheritedStoreName: string | null | undefined;
			if (body.recurrenceId) {
				const recurringPayment = await queryFirst(
					db.sql.public.Recurrence.select("originFinancialAccountId", "storeName")
						.where((fields, functions) => functions.eq(fields.id, body.recurrenceId!))
						.limit(1)
						.build(),
				);
				inheritedStoreName = recurringPayment?.storeName;
				if (!originFinancialAccountId && !body.destinationFinancialAccountId) {
					originFinancialAccountId = recurringPayment?.originFinancialAccountId ?? undefined;
					inheritedPaymentAccount = Boolean(originFinancialAccountId);
				}
			}
			if (originFinancialAccountId) {
				if (inheritedPaymentAccount)
					await assertDirectOwnership("FinancialAccount", originFinancialAccountId, actor);
				else
					await assertBalanceAccountOwnership(originFinancialAccountId, actor, {
						allowCashback: (body.type ?? "EXPENSE") === "EXPENSE" || body.type === "TRANSFER",
						allowCrypto: true,
						allowPoints: (body.type ?? "EXPENSE") !== "INCOME",
					});
			}
			if (body.destinationFinancialAccountId) {
				await assertBalanceAccountOwnership(body.destinationFinancialAccountId, actor, {
					allowCashback: (body.type ?? "EXPENSE") === "INCOME",
					allowCrypto: true,
					allowPoints: (body.type ?? "EXPENSE") === "INCOME" || body.type === "TRANSFER",
				});
			}
			const hasExplicitTags = body.tags !== undefined;
			const linkedTagSource = body.recurrenceId
				? { entityId: body.recurrenceId, entityType: "RECURRENCE" }
				: undefined;
			const inputTags = hasExplicitTags
				? normalizeTags(body.tags)
				: linkedTagSource
					? ((await getTagsByEntity(linkedTagSource.entityType, [linkedTagSource.entityId])).get(
							linkedTagSource.entityId,
						) ?? [])
					: [];
			if (!originFinancialAccountId && !body.destinationFinancialAccountId && !body.recurrenceId) {
				throw new HttpException("Informe uma conta financeira ou recorrência", 400);
			}
			let storeName = body.storeName ?? inheritedStoreName;
			if (storeName && (body.type ?? "EXPENSE") !== "EXPENSE") {
				throw new HttpException("Loja só pode ser informada em transações de saída", 400);
			}
			storeName = await applyAccountRestriction(originFinancialAccountId, {
				paymentCreditCardId: body.paymentCreditCardId,
				storeName,
				type: body.type ?? "EXPENSE",
			});
			if (storeName) await resolveStore(userId, storeName);
			const recurrenceOccurrenceDate = body.recurrenceId
				? (body.recurrenceOccurrenceDate ?? body.date)
				: undefined;
			const findExistingOccurrence = () => {
				if (body.recurrenceId && recurrenceOccurrenceDate) {
					return queryFirst(
						db.sql.public.Transaction.select(...transactionColumns)
							.where((fields, functions) =>
								functions.and(
									functions.eq(fields.recurrenceId, body.recurrenceId!),
									functions.eq(fields.recurrenceOccurrenceDate, recurrenceOccurrenceDate),
								),
							)
							.limit(1)
							.build(),
					);
				}
				return Promise.resolve(undefined);
			};
			if (body.recurrenceId && recurrenceOccurrenceDate) {
				const scheduledDate = recurrenceOccurrenceDate;
				await materializeRecurrence(userId, body.recurrenceId, scheduledDate, {
					from: scheduledDate,
					through: scheduledDate,
				});
				const concrete = await findExistingOccurrence();
				if (!concrete)
					throw new HttpException(
						"Ocorrência indisponível, excluída ou pertencente ao cartão",
						409,
					);
			}
			const originNetworkId = body.originNetworkId ?? null;
			const destinationNetworkId = body.destinationNetworkId ?? null;
			const booking = bookingSide({
				destinationAccountId: body.destinationFinancialAccountId,
				destinationNetworkId,
				originAccountId: originFinancialAccountId,
				originNetworkId,
				type: body.type ?? "EXPENSE",
			});
			const money = await resolveAssetFinancialMoney({
				amount: body.amount,
				currency: body.currency,
				date: body.date,
				fees:
					body.fees ??
					(body.feeAmount
						? [{ amount: body.feeAmount, name: body.feeDescription ?? "Taxa", type: "FIXED" }]
						: []),
				networkId: booking.networkId,
				targetCurrency: await financialAccountCurrency(
					booking.accountId ?? body.destinationFinancialAccountId,
					body.bookingCurrency ?? body.currency,
					{ networkId: booking.networkId, userId: actor },
				),
			});
			const explicitSides =
				(await isPointsAccount(originFinancialAccountId)) ||
				(Boolean(originFinancialAccountId) &&
					(await isPointsAccount(body.destinationFinancialAccountId)));
			const sides = await resolveSides({
				amount: money.amount,
				currency: money.bookingCurrency,
				date: body.date,
				destinationAmount: body.destinationAmount,
				destinationCurrency: body.destinationFinancialAccountId
					? await financialAccountCurrency(
							body.destinationFinancialAccountId,
							body.destinationCurrency,
							{
								defaultAsset: money.bookingCurrency,
								networkId: destinationNetworkId,
								userId: actor,
							},
						)
					: null,
				destinationNetworkId,
				explicitSides,
				networkId: booking.networkId,
				paymentAmount: body.paymentAmount,
				paymentCurrency: body.paymentCreditCardId
					? await creditCardCurrency(body.paymentCreditCardId)
					: null,
			});
			if (isCryptoAsset(money.bookingCurrency) && (body.debtSplit || body.matchDebtEventId))
				throw new HttpException("Dívidas exigem ativo fiat", 400);
			let normalizedRedemption: NormalizedPointsRedemption | null = null;
			if (body.redemption) {
				const originAccount = await redemptionAccount(originFinancialAccountId);
				const destinationAccount = await redemptionAccount(body.destinationFinancialAccountId);
				const destinationIsPoints =
					destinationAccount?.type === "REWARDS" && destinationAccount.rewardsKind === "POINTS";
				normalizedRedemption = assertPointsRedemption(body.redemption, {
					destinationAccountType: destinationAccount?.type ?? null,
					destinationIsPoints,
					hasPaymentCard: Boolean(body.paymentCreditCardId),
					hasRecurrence: Boolean(body.recurrenceId),
					sourceIsPoints:
						originAccount?.type === "REWARDS" && originAccount.rewardsKind === "POINTS",
					type: body.type ?? "EXPENSE",
				});
				if (normalizedRedemption.programId)
					await assertVisibleRewardsProgram(userId, normalizedRedemption.programId);
				if (normalizedRedemption.kind === "MILES" && destinationIsPoints) {
					const received = sides.destinationAmount;
					if (received == null)
						throw new HttpException("Informe as unidades recebidas no programa", 400);
					normalizedRedemption = { ...normalizedRedemption, receivedUnits: String(received) };
				}
			}
			if (body.contactUserId) assertFiatContactTransfer(money.bookingCurrency);
			const awaitingRowId = body.contactUserId ? crypto.randomUUID() : null;
			const networks = await resolveTransactionNetworks({
				bookingCurrency: money.bookingCurrency,
				currency: money.currency,
				destinationAccountId: body.destinationFinancialAccountId,
				destinationCurrency: sides.destinationCurrency,
				destinationNetworkId,
				fees: money.fees,
				fiatOnly: Boolean(body.paymentCreditCardId || body.recurrenceId),
				originAccountId: originFinancialAccountId,
				originNetworkId,
				type: body.type ?? "EXPENSE",
				userId: actor,
			});
			await declareFiatFeeAssets(originFinancialAccountId, money.fees, actor);
			await lockPaymentResources(body.paymentCreditCardId, originFinancialAccountId);
			let transaction = crossOwners
				? await createSharedTransfer({
						actor,
						body,
						crossOwners,
						money,
						networks,
						sides,
					})
				: await findExistingOccurrence();
			let wasCreated = Boolean(crossOwners && transaction);
			if (!transaction) {
				try {
					transaction = await queryFirst(
						db.sql.public.Transaction.insert([
							{
								amount: numeric<38, 18>(money.amount),
								bookingCurrency: money.bookingCurrency,
								conversionSource: sides.conversionSource,
								...(awaitingRowId && {
									counterpartTransactionId: awaitingRowId,
									counterpartUserId: body.contactUserId,
									linkedByUserId: actor,
								}),
								currency: money.currency,
								date: body.date,
								description: body.description ?? undefined,
								destinationAmount: nullableNumeric<38, 18>(sides.destinationAmount),
								destinationCurrency: sides.destinationCurrency,
								destinationFinancialAccountId: body.destinationFinancialAccountId,
								destinationNetworkId: networks.destinationNetworkId,
								exchangeRate: nullableNumeric<38, 18>(money.exchangeRate),
								fees: money.fees.map(fee => ({ ...fee })),
								isHidden: body.isHidden ?? false,
								originalAmount: numeric<38, 18>(money.originalAmount),
								originFinancialAccountId,
								originNetworkId: networks.originNetworkId,
								paymentAmount: nullableNumeric<38, 18>(sides.paymentAmount),
								paymentCreditCardId: body.paymentCreditCardId,
								paymentCurrency: sides.paymentCurrency,
								recurrenceId: body.recurrenceId,
								recurrenceOccurrenceDate,
								storeName,
								time: body.recurrenceId ? null : resolveTransactionTime(body.time),
								type: body.type ?? "EXPENSE",
								userId,
							},
						])
							.returning(...transactionColumns)
							.build(),
					);
					wasCreated = Boolean(transaction);
				} catch (error) {
					transaction = await findExistingOccurrence();
					if (!transaction) throw error;
				}
			}
			if (!transaction) throw new HttpException("Transaction not created", 500);
			if (wasCreated) {
				if (body.contactUserId && awaitingRowId)
					await createAwaitingRow(
						{ ...transaction, userId },
						body.contactUserId,
						contactSide,
						awaitingRowId,
					);
				if (body.paymentCreditCardId) await refreshCardPayments([body.paymentCreditCardId]);
				await replaceEntityTags({
					entityIds: [transaction.id],
					entityType: tagEntityType.transaction,
					tags: inputTags,
					userId,
				});
				const inheritedDebtSplit = body.recurrenceId
					? await getDebtSplitInput({ recurrenceId: body.recurrenceId })
					: undefined;
				if (
					isCryptoAsset(money.bookingCurrency) &&
					(body.debtSplit || inheritedDebtSplit || body.matchDebtEventId)
				)
					throw new HttpException("Dívidas exigem ativo fiat", 400);
				if (!isCryptoAsset(money.bookingCurrency))
					await linkTransactionToDebt({
						amount: Number(transaction.amount),
						date: body.date,
						debtSplit: await convertFixedSplitAtDate(
							inheritedDebtSplit ?? body.debtSplit,
							body.date,
							money.currency,
							money.bookingCurrency,
							ensureCurrencyRates,
						),
						description: body.description ?? undefined,
						matchEventId: body.matchDebtEventId,
						transactionId: transaction.id,
						type: debtTypeOf(transaction, Boolean(crossOwners || body.contactUserId)),
						userId,
					});
				const source = { transactionId: transaction.id };
				const redemption = normalizedRedemption;
				await withRawTransaction(async query => {
					if (redemption)
						await savePointsRedemption(query, {
							redemption,
							transactionId: transaction!.id,
							userId,
						});
					await refreshCashback(query, userId, [{ rematch: true, source }]);
					await addCashbackPrograms(query, userId, source, body.cashback);
				});
			}

			const tagsByTransaction = await getTagsByEntity(tagEntityType.transaction, [transaction.id]);
			if (wasCreated)
				for (const accountId of [
					transaction.originFinancialAccountId,
					transaction.destinationFinancialAccountId,
				])
					if (accountId)
						await enqueueAccountYieldRecalculation(
							accountId,
							new Date(transaction.date),
							`transaction:${transaction.id}`,
						);
			const tags = tagsByTransaction.get(transaction.id) ?? [];
			return {
				...withDateInstants(transaction),
				amount: String(transaction.amount),
				debtSplit: await getDebtSplitReturn(
					{ transactionId: transaction.id },
					Number(transaction.amount),
				),
				destinationAmount:
					transaction.destinationAmount == null ? null : String(transaction.destinationAmount),
				paymentAmount: transaction.paymentAmount == null ? null : String(transaction.paymentAmount),
				tags,
			};
		},
		{
			body: t.Object({
				amount: AssetAmountDTO,
				bookingCurrency: t.Optional(AssetCodeDTO),
				/** Cashback of programs outside the institutions' rules, like Méliuz. */
				cashback: t.Optional(CashbackProgramsDTO),
				/** Associated person on the other side of a transfer; only the actor's own account is informed. */
				contactUserId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				currency: t.Optional(AssetCodeDTO),
				date: t.String(),
				debtSplit: t.Optional(DebtSplitInputDTO),
				description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
				destinationAmount: t.Optional(AssetAmountDTO),
				destinationCurrency: t.Optional(AssetCodeDTO),
				destinationFinancialAccountId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				destinationNetworkId: t.Optional(t.Nullable(NetworkIdDTO)),
				feeAmount: t.Optional(AssetAmountDTO),
				feeDescription: t.Optional(t.String({ maxLength: 100 })),
				fees: t.Optional(t.Array(AssetFeeDTO, { maxItems: 20 })),
				isHidden: t.Optional(t.Boolean()),
				matchDebtEventId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				originFinancialAccountId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				originNetworkId: t.Optional(t.Nullable(NetworkIdDTO)),
				paymentAmount: t.Optional(AssetAmountDTO),
				paymentCreditCardId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				recurrenceId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				recurrenceOccurrenceDate: t.Optional(t.String()),
				redemption: t.Optional(PointsRedemptionBody),
				storeName: t.Optional(t.String({ maxLength: 200 })),
				tags: t.Optional(TagList),
				time: t.Optional(
					t.Nullable(t.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$" })),
				),
				type: t.Optional(TransactionType),
			}),
			detail: { operationId: "postTransactions", tags: ["Transactions"] },
		},
	)
	.patch(
		"/:id",
		async ({ params, body, request }) => {
			const actor = await requireUserId(request);
			const userId = await requireEditableOwner(
				"Transaction",
				params.id,
				actor,
				"Transação não encontrada",
			);
			if (await isLoanDisbursement(params.id)) {
				const locked = loanControlledFields.filter(field => body[field] !== undefined);
				if (locked.length)
					throw new HttpException(
						"O crédito de empréstimo é controlado pelo contrato e não pode ser alterado aqui",
						409,
					);
			}
			if (userId !== actor && body.matchDebtEventId)
				throw new HttpException("Conciliações de dívida só podem ser feitas pelo dono", 403);
			const inputTags = body.tags !== undefined ? normalizeTags(body.tags) : undefined;
			const existing = await queryFirst(
				db.sql.public.Transaction.select(...transactionColumns)
					.where((f, fn) => fn.eq(f.id, params.id))
					.limit(1)
					.build(),
			);

			if (!existing) {
				throw new HttpException("Transaction not found", 404);
			}
			const existingRedemption = await getPointsRedemption(params.id);
			if (
				existing.paymentCreditCardId &&
				body.paymentCreditCardId === undefined &&
				body.type !== undefined &&
				body.type !== "EXPENSE"
			) {
				body.paymentCreditCardId = null;
			}
			await lockPaymentResources(
				body.paymentCreditCardId ?? existing.paymentCreditCardId,
				body.originFinancialAccountId ?? existing.originFinancialAccountId,
			);
			const transactionType = body.type ?? existing.type;
			// A transfer already linked to another person keeps its other side; only the person who linked it may
			// point it at a different account.
			let relinked = false;
			if (
				transactionType === "TRANSFER" &&
				existing.counterpartFinancialAccountId &&
				(!existing.originFinancialAccountId || !existing.destinationFinancialAccountId)
			) {
				const missingKey = existing.originFinancialAccountId
					? "destinationFinancialAccountId"
					: "originFinancialAccountId";
				if (body[missingKey] === existing.counterpartFinancialAccountId) delete body[missingKey];
				else if (body[missingKey]) {
					if (existing.linkedByUserId && existing.linkedByUserId !== actor)
						throw new HttpException(
							"Somente quem criou a transferência pode trocar as contas dela",
							403,
						);
					relinked = true;
				}
			}
			const contactEdit = resolveContactEdit({
				actorId: actor,
				destinationAccountId:
					body.destinationFinancialAccountId !== undefined
						? body.destinationFinancialAccountId
						: existing.destinationFinancialAccountId,
				existing,
				originAccountId:
					body.originFinancialAccountId !== undefined
						? body.originFinancialAccountId
						: existing.originFinancialAccountId,
				requested: body.contactUserId,
				type: transactionType,
			});
			if (contactEdit.action === "FORBIDDEN")
				throw new HttpException(
					"Somente quem criou a transferência pode trocar a outra pessoa ou o sentido dela",
					403,
				);
			if (contactEdit.action === "INVALID")
				throw new HttpException("Uma transferência com outra pessoa tem somente uma conta sua", 400);
			if (contactEdit.action === "UNLINK") relinked = true;
			if (contactEdit.action === "LINK") {
				if (existing.linkedByUserId && existing.linkedByUserId !== actor)
					throw new HttpException(
						"Somente quem criou a transferência pode trocar as contas dela",
						403,
					);
				await assertContactTransfer(actor, {
					accountId:
						contactEdit.side === "ORIGIN"
							? (body.originFinancialAccountId ?? existing.originFinancialAccountId)
							: (body.destinationFinancialAccountId ?? existing.destinationFinancialAccountId),
					ownerId: userId,
					personId: contactEdit.personId,
					restricted: Boolean(
						body.paymentCreditCardId || existing.recurrenceId || body.matchDebtEventId,
					),
				});
				relinked = Boolean(existing.counterpartTransactionId);
			}
			if (body.debtSplit && !body.editsLinkedDebt && !relinked && transactionType === "TRANSFER")
				await assertDebtNotOnCounterpart(
					existing.counterpartTransactionId,
					body.debtSplit.participants.map(participant => participant.debtPersonId),
				);
			// Picking an account of another person turns the transfer into two linked one-sided rows: this row
			// keeps its owner's side and the other person's side is created after the update.
			let foreignSide: { accountId: string; ownerId: string; role: "destination" | "origin" } | null =
				null;
			if (transactionType === "TRANSFER") {
				const requestedOrigin =
					body.originFinancialAccountId !== undefined
						? body.originFinancialAccountId
						: existing.originFinancialAccountId;
				const requestedDestination =
					body.destinationFinancialAccountId !== undefined
						? body.destinationFinancialAccountId
						: existing.destinationFinancialAccountId;
				const crossOwners =
					requestedOrigin && requestedDestination
						? await crossOwnerTransferOwners(actor, requestedOrigin, requestedDestination)
						: null;
				if (crossOwners && requestedOrigin && requestedDestination) {
					if (crossOwners.originOwnerId !== userId && crossOwners.destinationOwnerId !== userId)
						throw new HttpException("A transferência não pode mudar de dono", 400);
					if (
						existing.paymentCreditCardId ||
						body.paymentCreditCardId ||
						existing.recurrenceId ||
						body.matchDebtEventId
					)
						throw new HttpException(
							"Transferências entre pessoas não aceitam cartão, recorrência nem conciliação de dívida",
							400,
						);
					foreignSide =
						crossOwners.originOwnerId === userId
							? {
									accountId: requestedDestination,
									ownerId: crossOwners.destinationOwnerId,
									role: "destination",
								}
							: {
									accountId: requestedOrigin,
									ownerId: crossOwners.originOwnerId,
									role: "origin",
								};
					if (foreignSide.role === "origin") body.originFinancialAccountId = null;
					else body.destinationFinancialAccountId = null;
				}
			}
			const originFinancialAccountId =
				body.originFinancialAccountId !== undefined
					? body.originFinancialAccountId
					: existing.originFinancialAccountId;
			const destinationFinancialAccountId =
				body.destinationFinancialAccountId !== undefined
					? body.destinationFinancialAccountId
					: existing.destinationFinancialAccountId;
			const awaitingFilled = Boolean(
				existing.awaitingAccountSide && (originFinancialAccountId || destinationFinancialAccountId),
			);
			if (existing.awaitingAccountSide && !awaitingFilled && transactionType !== "TRANSFER")
				throw new HttpException("Escolha a conta desta movimentação", 400);
			if (originFinancialAccountId)
				await assertBalanceAccountOwnership(originFinancialAccountId, userId, {
					allowCashback: transactionType === "EXPENSE" || transactionType === "TRANSFER",
					allowCrypto: true,
					allowPoints: transactionType !== "INCOME",
				});
			if (destinationFinancialAccountId)
				await assertBalanceAccountOwnership(destinationFinancialAccountId, userId, {
					allowCashback: transactionType === "INCOME",
					allowCrypto: true,
					allowPoints: transactionType === "INCOME" || transactionType === "TRANSFER",
				});
			if (
				(existing.paymentCreditCardId || body.paymentCreditCardId) &&
				(body.type ?? existing.type) !== "EXPENSE"
			) {
				throw new HttpException("A transação vinculada à fatura deve ser uma saída", 400);
			}
			if (body.paymentCreditCardId) await assertCreditCardOwnership(body.paymentCreditCardId, userId);
			if (body.amount !== undefined && Number(body.amount) <= 0) {
				throw new HttpException("Informe um valor maior que zero", 400);
			}
			if (body.storeName && (body.type ?? existing.type) !== "EXPENSE") {
				throw new HttpException("Loja só pode ser informada em transações de saída", 400);
			}
			if (body.storeName) await resolveStore(userId, body.storeName);
			const previousStoreName = body.storeName !== undefined ? body.storeName : existing.storeName;
			const restrictedStoreName = await applyAccountRestriction(originFinancialAccountId, {
				paymentCreditCardId:
					body.paymentCreditCardId !== undefined
						? body.paymentCreditCardId
						: existing.paymentCreditCardId,
				storeName: previousStoreName,
				type: transactionType,
			});
			if (restrictedStoreName !== previousStoreName) body.storeName = restrictedStoreName;

			// Clearing an account clears its network unless the caller says otherwise.
			const originNetworkId =
				body.originNetworkId !== undefined
					? body.originNetworkId
					: body.originFinancialAccountId === null
						? null
						: existing.originNetworkId;
			const destinationNetworkId =
				body.destinationNetworkId !== undefined
					? body.destinationNetworkId
					: body.destinationFinancialAccountId === null
						? null
						: existing.destinationNetworkId;
			const moneyChanged =
				body.originNetworkId !== undefined ||
				body.destinationNetworkId !== undefined ||
				body.amount !== undefined ||
				body.currency !== undefined ||
				body.bookingCurrency !== undefined ||
				body.fees !== undefined ||
				body.feeAmount !== undefined ||
				body.date !== undefined ||
				body.originFinancialAccountId !== undefined ||
				body.destinationFinancialAccountId !== undefined ||
				body.type !== undefined;
			const booking = bookingSide({
				destinationAccountId: destinationFinancialAccountId,
				destinationNetworkId,
				originAccountId: originFinancialAccountId,
				originNetworkId,
				type: transactionType,
			});
			const money = moneyChanged
				? await resolveAssetFinancialMoney({
						amount: body.amount ?? String(existing.originalAmount ?? existing.amount),
						currency: body.currency ?? existing.currency,
						date: body.date ?? existing.date,
						fees:
							body.fees ??
							(body.feeAmount !== undefined
								? body.feeAmount
									? [
											{
												amount: body.feeAmount,
												name: body.feeDescription ?? "Taxa",
												type: "FIXED",
											},
										]
									: []
								: (existing.fees as never)),
						networkId: booking.networkId,
						targetCurrency: await financialAccountCurrency(
							booking.accountId ?? destinationFinancialAccountId,
							body.bookingCurrency ?? existing.bookingCurrency,
							{ networkId: booking.networkId, userId: actor },
						),
					})
				: undefined;
			if (contactEdit.action === "LINK" || (contactEdit.action === "KEEP" && money))
				assertFiatContactTransfer(money?.bookingCurrency ?? existing.bookingCurrency);
			const paymentCreditCardId =
				body.paymentCreditCardId !== undefined
					? body.paymentCreditCardId
					: existing.paymentCreditCardId;
			const sidesChanged =
				moneyChanged ||
				body.destinationAmount !== undefined ||
				body.destinationCurrency !== undefined ||
				body.paymentAmount !== undefined ||
				body.paymentCreditCardId !== undefined;
			const sides = sidesChanged
				? await resolveSides({
						amount: money?.amount ?? String(existing.amount),
						currency: money?.bookingCurrency ?? existing.bookingCurrency,
						date: body.date ?? existing.date,
						destinationAmount:
							body.destinationAmount ??
							(!moneyChanged && body.destinationFinancialAccountId === undefined
								? existing.destinationAmount == null
									? undefined
									: String(existing.destinationAmount)
								: undefined),
						destinationCurrency: destinationFinancialAccountId
							? await financialAccountCurrency(
									destinationFinancialAccountId,
									body.destinationCurrency ?? existing.destinationCurrency ?? undefined,
									{
										defaultAsset: money?.bookingCurrency ?? existing.bookingCurrency,
										networkId: destinationNetworkId,
										userId: actor,
									},
								)
							: null,
						destinationNetworkId,
						explicitSides:
							(await isPointsAccount(originFinancialAccountId)) ||
							(Boolean(originFinancialAccountId) &&
								(await isPointsAccount(destinationFinancialAccountId))),
						networkId: booking.networkId,
						paymentAmount:
							body.paymentAmount ??
							(!moneyChanged && body.paymentCreditCardId === undefined
								? existing.paymentAmount == null
									? undefined
									: String(existing.paymentAmount)
								: undefined),
						paymentCurrency: paymentCreditCardId
							? await creditCardCurrency(paymentCreditCardId)
							: null,
					})
				: undefined;
			if (
				isCryptoAsset(money?.bookingCurrency ?? existing.bookingCurrency) &&
				(body.debtSplit || body.matchDebtEventId)
			)
				throw new HttpException("Dívidas exigem ativo fiat", 400);
			const networks = sidesChanged
				? await resolveTransactionNetworks({
						bookingCurrency: money?.bookingCurrency ?? existing.bookingCurrency,
						currency: money?.currency ?? existing.currency,
						destinationAccountId: destinationFinancialAccountId,
						destinationCurrency: sides?.destinationCurrency ?? existing.destinationCurrency,
						destinationNetworkId,
						fees: (money?.fees ?? existing.fees ?? []) as never,
						fiatOnly: Boolean(paymentCreditCardId || existing.recurrenceId),
						originAccountId: originFinancialAccountId,
						originNetworkId,
						transactionId: existing.id,
						type: transactionType as TransactionKind,
						userId: actor,
					})
				: undefined;
			let normalizedRedemption: NormalizedPointsRedemption | null = null;
			if (body.redemption !== undefined || existingRedemption) {
				const originAccount = await redemptionAccount(originFinancialAccountId);
				const destinationAccount = await redemptionAccount(destinationFinancialAccountId);
				const destinationIsPoints =
					destinationAccount?.type === "REWARDS" && destinationAccount.rewardsKind === "POINTS";
				const redemptionInput: PointsRedemptionInput = body.redemption ?? {
					kind: existingRedemption!.kind,
					programId: existingRedemption!.programId,
					receivedUnits: destinationIsPoints ? null : existingRedemption!.receivedUnits,
					referenceAmount: existingRedemption!.referenceAmount,
					referenceCurrency: existingRedemption!.referenceCurrency,
				};
				normalizedRedemption = assertPointsRedemption(redemptionInput, {
					destinationAccountType: destinationAccount?.type ?? null,
					destinationIsPoints,
					hasPaymentCard: Boolean(paymentCreditCardId),
					hasRecurrence: Boolean(existing.recurrenceId),
					sourceIsPoints:
						originAccount?.type === "REWARDS" && originAccount.rewardsKind === "POINTS",
					type: transactionType,
				});
				if (normalizedRedemption.programId)
					await assertVisibleRewardsProgram(userId, normalizedRedemption.programId);
				if (normalizedRedemption.kind === "MILES" && destinationIsPoints) {
					const received =
						sides?.destinationAmount ??
						(existing.destinationAmount == null ? null : String(existing.destinationAmount));
					if (received == null)
						throw new HttpException("Informe as unidades recebidas no programa", 400);
					normalizedRedemption = { ...normalizedRedemption, receivedUnits: String(received) };
				}
			}
			if (money) await declareFiatFeeAssets(originFinancialAccountId, money.fees, actor);
			// Record history for changed fields
			const historyEntries: Array<{
				transactionId: string;
				field: string;
				oldValue: string | null;
				newValue: string | null;
			}> = [];

			if (body.amount !== undefined && body.amount !== String(existing.amount)) {
				historyEntries.push({
					field: "amount",
					newValue: String(body.amount),
					oldValue: String(existing.amount),
					transactionId: params.id,
				});
			}
			if (body.description !== undefined && body.description !== existing.description) {
				historyEntries.push({
					field: "description",
					newValue: body.description,
					oldValue: existing.description,
					transactionId: params.id,
				});
			}
			if (body.storeName !== undefined && body.storeName !== existing.storeName) {
				historyEntries.push({
					field: "storeName",
					newValue: body.storeName,
					oldValue: existing.storeName,
					transactionId: params.id,
				});
			}
			if (existing.recurrenceId) {
				historyEntries.push({
					field: "manualEdit",
					newValue: null,
					oldValue: null,
					transactionId: params.id,
				});
			}

			if (relinked) {
				// The old other side goes away: the new accounts either make it one row again or get a fresh one.
				// Someone who only received the transfer leaves it alone: the registering person's row is not theirs.
				const previous =
					!existing.linkedByUserId || existing.linkedByUserId === actor
						? await editableCounterpart(actor, existing.counterpartTransactionId)
						: null;
				if (previous) {
					await replaceEntityTags({
						entityIds: [previous.id],
						entityType: tagEntityType.transaction,
						tags: [],
						userId: previous.ownerId,
					});
					await deleteCreatorDebtEventForTransaction(previous.id, previous.ownerId);
					await executeStatement(
						db.sql.public.Transaction.delete()
							.where((f, fn) => fn.eq(f.id, previous.id))
							.build(),
					);
				}
			}
			const { separated, transaction } = await withRawTransaction(async query => {
				if (historyEntries.length > 0)
					await executeStatement(db.sql.public.TransactionHistory.insert(historyEntries).build());
				const separated = await releaseSeparatedHistory([params.id]);
				if (normalizedRedemption)
					await savePointsRedemption(query, {
						redemption: normalizedRedemption,
						transactionId: params.id,
						userId,
					});
				const saved = await queryFirst(
					db.sql.public.Transaction.update({
						...(relinked && {
							counterpartFinancialAccountId: null,
							counterpartTransactionId: null,
							counterpartUserId: null,
							linkedByUserId: null,
						}),
						...((relinked || awaitingFilled) && { awaitingAccountSide: null }),
						...(sides && {
							conversionSource: sides.conversionSource,
							destinationAmount: nullableNumeric<38, 18>(sides.destinationAmount),
							destinationCurrency: sides.destinationCurrency,
							paymentAmount: nullableNumeric<38, 18>(sides.paymentAmount),
							paymentCurrency: sides.paymentCurrency,
						}),
						...(money && {
							amount: numeric<38, 18>(money.amount),
							bookingCurrency: money.bookingCurrency,
							currency: money.currency,
							exchangeRate: nullableNumeric<38, 18>(money.exchangeRate),
							fees: money.fees.map(fee => ({ ...fee })),
							originalAmount: numeric<38, 18>(money.originalAmount),
						}),
						...(body.date && { date: body.date }),
						...(body.time !== undefined && { time: body.time }),
						...(body.description !== undefined && { description: body.description }),
						...(body.storeName !== undefined && { storeName: body.storeName }),
						...(body.isHidden !== undefined && { isHidden: body.isHidden }),
						...(body.type && { type: body.type }),
						...(body.paymentCreditCardId !== undefined && {
							paymentCreditCardId: body.paymentCreditCardId,
						}),
						...(body.originFinancialAccountId !== undefined && {
							originFinancialAccountId: body.originFinancialAccountId,
						}),
						...(body.destinationFinancialAccountId !== undefined && {
							destinationFinancialAccountId: body.destinationFinancialAccountId,
						}),
						...(networks && {
							destinationNetworkId: networks.destinationNetworkId,
							originNetworkId: networks.originNetworkId,
						}),
						updatedAt: new Date(),
					})
						.where((f, fn) => fn.eq(f.id, params.id))
						.returning(...transactionColumns)
						.build(),
				);
				if (saved)
					await followPaymentTransaction(userId, saved.id, {
						accountId: saved.originFinancialAccountId,
						amount: Number(saved.amount),
						currency: saved.bookingCurrency,
						date: String(saved.date).slice(0, 10),
						moved: String(saved.date).slice(0, 10) !== String(existing.date).slice(0, 10),
						...(body.time !== undefined && { time: saved.time }),
						type: saved.type,
					});
				return { separated, transaction: saved };
			});
			if (!transaction) throw new HttpException("Transaction not found", 404);
			if (body.date && String(transaction.date).slice(0, 10) !== String(existing.date).slice(0, 10))
				await followSourceTransactionDate(
					userId,
					transaction.id,
					String(transaction.date).slice(0, 10),
				);
			const changedCards = [
				...new Set(
					[existing.paymentCreditCardId, transaction.paymentCreditCardId].filter(
						(id): id is string => Boolean(id),
					),
				),
			];
			if (changedCards.length) await refreshCardPayments(changedCards);
			const betweenPeople = Boolean(
				foreignSide || contactEdit.action === "LINK" || transaction.counterpartTransactionId,
			);
			const debtSource = foreignSide ? null : await linkedDebtSource(actor, transaction);
			if (!isCryptoAsset(transaction.bookingCurrency))
				await syncTransactionDebtEvent({
					amount: Number(transaction.amount),
					date: transaction.date,
					debtSplit: await convertFixedSplitAtDate(
						debtSource ? undefined : body.debtSplit,
						new Date(transaction.date),
						transaction.currency ?? "BRL",
						transaction.bookingCurrency ?? "BRL",
						ensureCurrencyRates,
					),
					description: transaction.description ?? undefined,
					matchEventId: body.matchDebtEventId,
					transactionId: transaction.id,
					type: debtTypeOf(transaction, betweenPeople),
					userId,
				});
			if (inputTags !== undefined) {
				await replaceEntityTags({
					entityIds: [transaction.id],
					entityType: tagEntityType.transaction,
					tags: inputTags,
					userId,
				});
			}
			const linkedAccountIds: string[] = [];
			if (foreignSide) {
				const ownAccountId =
					foreignSide.role === "origin"
						? transaction.destinationFinancialAccountId
						: transaction.originFinancialAccountId;
				const counterpartRow = counterpartRowOf(
					{ ...transaction, createdByUserId: transaction.createdByUserId ?? userId },
					{ ...foreignSide, networkId: null },
					ownAccountId!,
					actor,
				);
				await withTransaction(async scoped => {
					await scoped.executeStatement(
						scoped.db.sql.public.Transaction.insert([counterpartRow]).build(),
					);
					await scoped.executeStatement(
						scoped.db.sql.public.Transaction.update({
							counterpartFinancialAccountId: foreignSide.accountId,
							counterpartTransactionId: counterpartRow.id,
							linkedByUserId: actor,
						})
							.where((f, fn) => fn.eq(f.id, transaction.id))
							.build(),
					);
				});
				Object.assign(transaction, {
					counterpartFinancialAccountId: foreignSide.accountId,
					counterpartTransactionId: counterpartRow.id,
				});
				await copyTransactionTags(
					foreignSide.ownerId,
					counterpartRow.id,
					inputTags ??
						(await getTagsByEntity(tagEntityType.transaction, [transaction.id])).get(
							transaction.id,
						) ??
						[],
				);
				linkedAccountIds.push(foreignSide.accountId);
			} else if (contactEdit.action === "LINK") {
				const link = {
					counterpartTransactionId: await createAwaitingRow(
						{ ...transaction, userId },
						contactEdit.personId,
						contactEdit.side,
					),
					counterpartUserId: contactEdit.personId,
					linkedByUserId: actor,
				};
				await executeStatement(
					db.sql.public.Transaction.update(link)
						.where((f, fn) => fn.eq(f.id, transaction.id))
						.build(),
				);
				Object.assign(transaction, link);
			} else if (transaction.counterpartTransactionId) {
				const mirrored = await mirrorTransferEdit(actor, transaction);
				for (const accountId of [
					mirrored?.originFinancialAccountId,
					mirrored?.destinationFinancialAccountId,
				])
					if (accountId) linkedAccountIds.push(accountId);
				// A debt the receiver registered on their own row follows the mirrored amount and date.
				if (mirrored?.destinationFinancialAccountId && !isCryptoAsset(mirrored.bookingCurrency))
					await syncTransactionDebtEvent({
						amount: Number(mirrored.amount),
						date: transaction.date,
						description: transaction.description ?? undefined,
						transactionId: mirrored.id,
						type: "INCOME",
						userId: mirrored.ownerId,
					});
			}
			await restoreSeparatedHistory(separated);
			// After mirroring, so the debt follows the sending row's new amount and date.
			// Opt-in: clients unaware of the linked debt send `debtSplit: null` when saving a receiving row.
			if (debtSource && body.editsLinkedDebt && !isCryptoAsset(debtSource.bookingCurrency))
				await syncTransactionDebtEvent({
					amount: Number(debtSource.amount),
					date: transaction.date,
					debtSplit: await convertFixedSplitAtDate(
						body.debtSplit,
						new Date(transaction.date),
						debtSource.currency ?? "BRL",
						debtSource.bookingCurrency,
						ensureCurrencyRates,
					),
					description: transaction.description ?? undefined,
					transactionId: debtSource.id,
					type: "EXPENSE",
					userId: debtSource.ownerId,
				});
			await withRawTransaction(query =>
				refreshCashback(query, userId, [
					{
						rematch:
							existing.storeName !== transaction.storeName ||
							existing.type !== transaction.type ||
							existing.paymentCreditCardId !== transaction.paymentCreditCardId ||
							existing.originFinancialAccountId !== transaction.originFinancialAccountId ||
							String(existing.date) !== String(transaction.date) ||
							inputTags !== undefined,
						source: { transactionId: transaction.id },
					},
				]),
			);
			const recalculationDate =
				new Date(existing.date) < new Date(transaction.date) ? existing.date : transaction.date;
			for (const accountId of new Set(
				[
					existing.originFinancialAccountId,
					existing.destinationFinancialAccountId,
					transaction.originFinancialAccountId,
					transaction.destinationFinancialAccountId,
					...linkedAccountIds,
				].filter((id): id is string => Boolean(id)),
			))
				await enqueueAccountYieldRecalculation(
					accountId,
					new Date(recalculationDate),
					`transaction:${transaction.id}:${Date.now()}`,
				);

			const tagsByTransaction = await getTagsByEntity(tagEntityType.transaction, [transaction.id]);
			const tags = tagsByTransaction.get(transaction.id) ?? [];
			return {
				...withDateInstants(transaction),
				amount: String(transaction.amount),
				...(await transactionDebt(actor, transaction)),
				destinationAmount:
					transaction.destinationAmount == null ? null : String(transaction.destinationAmount),
				paymentAmount: transaction.paymentAmount == null ? null : String(transaction.paymentAmount),
				tags,
			};
		},
		{
			body: t.Object({
				amount: t.Optional(AssetAmountDTO),
				bookingCurrency: t.Optional(AssetCodeDTO),
				/** Associated person on the other side; omitted keeps the current one, `null` removes them. */
				contactUserId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				currency: t.Optional(AssetCodeDTO),
				date: t.Optional(t.String()),
				debtSplit: t.Optional(t.Nullable(DebtSplitInputDTO)),
				description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
				destinationAmount: t.Optional(AssetAmountDTO),
				destinationCurrency: t.Optional(AssetCodeDTO),
				destinationFinancialAccountId: t.Optional(
					t.Nullable(t.String({ maxLength: 36, minLength: 1 })),
				),
				destinationNetworkId: t.Optional(t.Nullable(NetworkIdDTO)),
				/** `debtSplit` then targets the sending row of a received transfer. */
				editsLinkedDebt: t.Optional(t.Boolean()),
				feeAmount: t.Optional(AssetAmountDTO),
				feeDescription: t.Optional(t.String({ maxLength: 100 })),
				fees: t.Optional(t.Array(AssetFeeDTO, { maxItems: 20 })),
				isHidden: t.Optional(t.Boolean()),
				matchDebtEventId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				originFinancialAccountId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				originNetworkId: t.Optional(t.Nullable(NetworkIdDTO)),
				paymentAmount: t.Optional(AssetAmountDTO),
				paymentCreditCardId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
				redemption: t.Optional(PointsRedemptionBody),
				storeName: t.Optional(t.Nullable(t.String({ maxLength: 200 }))),
				tags: t.Optional(TagList),
				time: t.Optional(
					t.Nullable(t.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$" })),
				),
				type: t.Optional(TransactionType),
			}),
			detail: { operationId: "patchTransactionsById", tags: ["Transactions"] },
			params: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	)
	.delete(
		"/:id",
		async ({ params, request }) => {
			const actor = await requireUserId(request);
			const userId = await requireEditableOwner(
				"Transaction",
				params.id,
				actor,
				"Transação não encontrada",
			);
			const existing = await queryFirst(
				db.sql.public.Transaction.select(...transactionColumns)
					.where((f, fn) => fn.eq(f.id, params.id))
					.limit(1)
					.build(),
			);

			if (!existing) {
				throw new HttpException("Transaction not found", 404);
			}
			if (await isLoanDisbursement(params.id))
				throw new HttpException(
					"O crédito de empréstimo é controlado pelo contrato e não pode ser excluído",
					409,
				);

			// The other person's side goes away with this one while the actor can still edit it.
			// Ignoring a transfer another person registered never removes it from their account.
			const counterpart = existing.awaitingAccountSide
				? null
				: await editableCounterpart(actor, existing.counterpartTransactionId);
			await withRawTransaction(async () => {
				await deletePaymentOfTransaction(userId, params.id, actor);
				for (const [id, owner] of [
					[params.id, userId],
					...(counterpart ? [[counterpart.id, counterpart.ownerId]] : []),
				] as const) {
					await replaceEntityTags({
						entityIds: [id],
						entityType: tagEntityType.transaction,
						tags: [],
						userId: owner,
					});
					await deleteCreatorDebtEventForTransaction(id, owner);
					await executeStatement(
						db.sql.public.Transaction.delete()
							.where((f, fn) => fn.eq(f.id, id))
							.build(),
					);
				}
			});
			await withRawTransaction(query => refreshCashback(query, userId, [], true));
			for (const accountId of [
				counterpart?.originFinancialAccountId,
				counterpart?.destinationFinancialAccountId,
			])
				if (accountId)
					await enqueueAccountYieldRecalculation(
						accountId,
						new Date(existing.date),
						`transaction-delete:${counterpart?.id}`,
					);
			if (existing.paymentCreditCardId) await refreshCardPayments([existing.paymentCreditCardId]);
			for (const accountId of [
				existing.originFinancialAccountId,
				existing.destinationFinancialAccountId,
			])
				if (accountId)
					await enqueueAccountYieldRecalculation(
						accountId,
						new Date(existing.date),
						`transaction-delete:${existing.id}`,
					);
			return { success: true };
		},
		{
			detail: { operationId: "deleteTransactionsById", tags: ["Transactions"] },
			params: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
			}),
		},
	);

/** Rules of a transfer registered with an associated person, before any money is resolved. */
async function assertContactTransfer(
	actor: string,
	input: {
		accountId?: string | null;
		ownerId: string;
		personId: string;
		restricted: boolean;
	},
) {
	if (input.ownerId !== actor)
		throw new HttpException("Transferências com conhecidos usam somente contas suas", 400);
	if (input.restricted)
		throw new HttpException(
			"Transferências entre pessoas não aceitam cartão, recorrência nem conciliação de dívida",
			400,
		);
	if (await isPointsAccount(input.accountId))
		throw new HttpException("Conta de pontos não pode transferir para outra pessoa", 400);
	await requireContact(actor, input.personId);
}

function assertFiatContactTransfer(currency: string) {
	if (isCryptoAsset(currency))
		throw new HttpException("Transferências com conhecidos exigem moeda fiduciária", 400);
}

/** The row's own debt split, or the sending side's when this is the receiving row of a transfer between people. */
async function transactionDebt(
	actor: string,
	transaction: {
		amount: unknown;
		counterpartTransactionId?: string | null;
		id: string;
		originFinancialAccountId?: string | null;
		type: string;
	},
) {
	const source = await linkedDebtSource(actor, transaction);
	const target = source ?? transaction;
	return {
		debtSplit: await getDebtSplitReturn({ transactionId: target.id }, Number(target.amount)),
		linkedDebt: source && {
			amount: String(source.amount),
			currency: source.bookingCurrency,
			ownerId: source.ownerId,
		},
	};
}

/** Inserts the two linked one-sided rows of a transfer between two owners and returns the origin side's row. */
async function createSharedTransfer(input: {
	actor: string;
	body: {
		date: string;
		description?: null | string;
		destinationFinancialAccountId?: string;
		isHidden?: boolean;
		originFinancialAccountId?: string;
		tags?: readonly string[];
		time?: null | string;
	};
	crossOwners: { destinationOwnerId: string; originOwnerId: string };
	money: Awaited<ReturnType<typeof resolveAssetFinancialMoney>>;
	networks: { destinationNetworkId: null | string; originNetworkId: null | string };
	sides: Awaited<ReturnType<typeof resolveSides>>;
}) {
	const { body, crossOwners, money, networks, sides } = input;
	const split = splitTransferRows({
		amount: money.amount,
		bookingCurrency: money.bookingCurrency,
		conversionSource: sides.conversionSource,
		currency: money.currency,
		date: body.date,
		description: body.description,
		destination: {
			accountId: body.destinationFinancialAccountId!,
			networkId: networks.destinationNetworkId,
			ownerId: crossOwners.destinationOwnerId,
		},
		destinationAmount: sides.destinationAmount,
		destinationCurrency: sides.destinationCurrency,
		exchangeRate: money.exchangeRate,
		fees: money.fees,
		isHidden: body.isHidden,
		linkedByUserId: input.actor,
		origin: {
			accountId: body.originFinancialAccountId!,
			networkId: networks.originNetworkId,
			ownerId: crossOwners.originOwnerId,
		},
		originalAmount: money.originalAmount,
		time: resolveTransactionTime(body.time),
	});
	await withTransaction(async transaction => {
		await transaction.executeStatement(
			transaction.db.sql.public.Transaction.insert([split.originRow]).build(),
		);
		await transaction.executeStatement(
			transaction.db.sql.public.Transaction.insert([split.destinationRow]).build(),
		);
	});
	const tags = normalizeTags(body.tags);
	await copyTransactionTags(crossOwners.destinationOwnerId, split.destinationRow.id, tags);
	await enqueueAccountYieldRecalculation(
		body.destinationFinancialAccountId!,
		new Date(body.date),
		`transaction:${split.destinationRow.id}`,
	);
	return queryFirst(
		db.sql.public.Transaction.select(...transactionColumns)
			.where((fields, functions) => functions.eq(fields.id, split.originRow.id))
			.limit(1)
			.build(),
	);
}

/** Fiat fees in another currency than the booked one are declared lazily on the (non-crypto) origin account. */
async function declareFiatFeeAssets(
	originAccountId: string | null | undefined,
	fees: readonly { assetCode?: string }[],
	userId: string,
) {
	if (!originAccountId) return;
	for (const fee of fees)
		if (fee.assetCode && (await resolveAssetKind(fee.assetCode, userId)) === "FIAT")
			await financialAccountCurrency(originAccountId, fee.assetCode);
}

async function lockPaymentResources(cardId: string | null | undefined, accountId: string | null | undefined) {
	if (cardId)
		await queryRows(
			db.sql.public.CreditCard.select("id")
				.where((fields, ops) => ops.eq(fields.id, cardId))
				.forUpdate()
				.build(),
		);
	if (accountId)
		await queryRows(
			db.sql.public.FinancialAccount.select("id")
				.where((fields, ops) => ops.eq(fields.id, accountId))
				.forUpdate()
				.build(),
		);
}
