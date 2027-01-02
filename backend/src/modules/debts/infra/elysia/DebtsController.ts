import { fromMinorUnits, toMinorUnits } from "@zaimu/finance/money";
import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { assertSupportedCurrency, defaultCurrency } from "~/modules/currencies/application/currency-defaults";
import {
	canEditDebtEvent,
	createDebtEvent,
	findOrCreatePerson,
	getAccessibleDebtEvent,
	getOwnedDebtPerson,
	hasDebtShare,
	listDebtPeople,
	listEditableDebtCreators,
	normalizeDebtPersonName,
	requireDebtLedgerOwner,
	resolveDebtPersonConnection,
} from "~/modules/debts/application";
import { debtPersonNameExpression, debtPersonNameJoins } from "~/modules/debts/application/debt-person-name";
import { calculateDebtSplitOrThrow } from "~/modules/debts/application/debt-splits";
import { sendDebtInvitationEmail } from "~/modules/debts/application/email";
import {
	ensureAcceptedContact,
	ensurePairContact,
	getAcceptedContactForUser,
	refreshContactStatus,
	updateContactAliasForUser,
} from "~/modules/sharing/application/contacts";
import {
	decodePaginationCursor,
	encodePaginationCursor,
	paginationFilterHash,
} from "~/shared/application/pagination-cursor";
import { HttpException } from "~/shared/errors";
import { distributedCache } from "~/shared/infra/cache";
import { db, executeStatement, param, queryFirst, queryRaw, queryRows } from "~/shared/infra/sql";
import { requirePendingInvitationRecipient } from "./debt-invitation";
import { normalizeDebtLedgerPerson } from "./debt-ledger-person";
import {
	DebtConnectionReturn,
	DebtEventPageReturn,
	DebtInvitationPreviewReturn,
	DebtInvitationReturn,
	DebtLedgerReturn,
	DebtMutationEventReturn,
	DebtMutationEventsReturn,
	DebtPersonReturn,
	DebtSuccessReturn,
	DebtSummaryReturn,
} from "./DebtsDTO";
import { DebtSplitInputDTO } from "./DebtSplitsDTO";

const PersonIdParams = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const EventIdParams = t.Object({ eventId: t.String({ maxLength: 36, minLength: 1 }) });
type DebtConnectionState = "PENDING" | "ACCEPTED" | "DECLINED" | "ENDED";
type DebtEventType = "ORIGIN" | "TRANSACTION" | "PURCHASE" | "MIGRATED_SETTLEMENT" | "LOAN";
interface DebtEventCursor {
	date: null | string;
	id: string;
}

const isDebtEventCursor = (value: unknown): value is DebtEventCursor => {
	if (!value || typeof value !== "object") return false;
	const candidate = value as Record<string, unknown>;
	return (
		(candidate.date === null || typeof candidate.date === "string") && typeof candidate.id === "string"
	);
};

/** People of `ownerId` the actor may use in a debt split: their own, or those of someone who shares data with EDIT. */
async function requireDebtOwner(actorId: string, ownerId: string, write = false) {
	if (ownerId === actorId) return ownerId;
	// Listing is also open to an "everything" rule, which exposes the ledger; creating needs EDIT.
	const shared = await queryRaw(
		`SELECT 1 FROM "DataShare" share JOIN "DataShareRule" rule ON rule."shareId"=share."id" WHERE share."ownerId"=$1 AND share."recipientId"=$2 AND share."status"='ACCEPTED' AND (rule."permission"='EDIT' OR (NOT $3::boolean AND rule."scope"='ALL')) LIMIT 1`,
		[ownerId, actorId, write],
	);
	if (!shared.length) throw new HttpException("Compartilhamento não encontrado", 404);
	return ownerId;
}

async function notifyDebtConnection(
	userId: string,
	connectionId: string,
	status: "ACCEPTED" | "DECLINED" | "PENDING",
) {
	await queryRaw(
		`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'DEBT_CONNECTION',$3::json)`,
		[crypto.randomUUID(), userId, JSON.stringify({ connectionId, status })],
	);
}

async function clearPendingDebtConnectionNotification(userId: string, connectionId: string) {
	await queryRaw(
		`DELETE FROM "AppNotification" WHERE "type"='DEBT_CONNECTION' AND "userId"=$1 AND "payload"->>'connectionId'=$2 AND "payload"->>'status'='PENDING'`,
		[userId, connectionId],
	);
}

async function hasAcceptedConnection(contactId: string | null | undefined) {
	return (await getContactConnection(contactId))?.status === "ACCEPTED";
}

async function getConnection(connectionId: string | null | undefined) {
	if (!connectionId) return undefined;
	const connection = await queryFirst(
		db.sql.public.DebtConnection.select("id", "requesterId", "recipientId", "contactId", "status")
			.where((fields, functions) => functions.eq(fields.id, connectionId))
			.limit(1)
			.build(),
	);
	return connection ? { ...connection, status: connection.status as DebtConnectionState } : undefined;
}

async function getContactConnection(contactId: string | null | undefined) {
	if (!contactId) return undefined;
	const connection = await queryFirst(
		db.sql.public.DebtConnection.select("id", "requesterId", "recipientId", "contactId", "status")
			.where((fields, functions) => functions.eq(fields.contactId, contactId))
			.limit(1)
			.build(),
	);
	return connection ? { ...connection, status: connection.status as DebtConnectionState } : undefined;
}

async function getPeopleLedger(userId: string) {
	const ownedPeople = await queryRaw<{ contactId: string | null; id: string; name: string }>(
		`SELECT dp."id",dp."contactId",${debtPersonNameExpression("dp")} AS "name"
		FROM "DebtPerson" dp
		${debtPersonNameJoins("dp")}
		WHERE dp."userId"=$1 AND dp."hiddenAt" IS NULL
		ORDER BY "name","id"`,
		[userId],
	);
	if (!ownedPeople.length) return [];
	const connectionIds = ownedPeople.flatMap(person => (person.contactId ? [person.contactId] : []));
	const connections = connectionIds.length
		? await queryRows(
				db.sql.public.DebtConnection.select("id", "status", "requesterId", "recipientId", "contactId")
					.where((fields, functions) => functions.in(fields.contactId, connectionIds))
					.build(),
			)
		: [];
	const linkedIds = [
		...new Set(
			connections.map(connection =>
				connection.requesterId === userId ? connection.recipientId : connection.requesterId,
			),
		),
	];
	const users = linkedIds.length
		? await queryRows(
				db.sql.public.user
					.select("id", "email")
					.where((fields, functions) => functions.in(fields.id, linkedIds))
					.build(),
			)
		: [];
	const sharedIds = connections
		.filter(connection => connection.status === "ACCEPTED" || connection.status === "ENDED")
		.map(connection => connection.id);
	// Aggregate in PostgreSQL before combining viewer-relative signs in integer minor units.
	const totals = await queryRows(
		db.sql.public.DebtEvent.select("debtPersonId", "connectionId", "currency", "createdByUserId")
			.where((fields, functions) =>
				functions.and(
					functions.eq(fields.deletedAt, null),
					functions.or(
						functions.in(
							fields.debtPersonId,
							ownedPeople.map(person => person.id),
						),
						...(sharedIds.length ? [functions.in(fields.connectionId, sharedIds)] : []),
					),
				),
			)
			.select((fields, functions) => ({ balance: functions.sum(fields.effect) }))
			.groupBy("debtPersonId", "connectionId", "currency", "createdByUserId")
			.build(),
	);
	const people = ownedPeople.flatMap(person => {
		const connection = connections.find(candidate => candidate.contactId === person.contactId);
		const accountId =
			connection && connection.status !== "ENDED"
				? connection.requesterId === userId
					? connection.recipientId
					: connection.requesterId
				: undefined;
		const balances = new Map<string, number>();
		for (const total of totals) {
			const sharedConnection =
				connection && (connection.status === "ACCEPTED" || connection.status === "ENDED");
			const belongs = sharedConnection
				? total.connectionId === connection.id ||
					(connection.status === "ENDED" &&
						total.connectionId === null &&
						total.debtPersonId === person.id)
				: total.debtPersonId === person.id;
			if (!belongs) continue;
			const units = toMinorUnits(Number(total.balance ?? 0), total.currency, -Number.MAX_SAFE_INTEGER);
			balances.set(
				total.currency,
				(balances.get(total.currency) ?? 0) + (total.createdByUserId === userId ? units : -units),
			);
		}
		if (!balances.size) balances.set("BRL", 0);
		return [...balances].map(([currency, balance]) => ({
			accountEmail: users.find(user => user.id === accountId)?.email ?? null,
			balance: fromMinorUnits(balance, currency),
			connectionStatus: (connection?.status ?? null) as DebtConnectionState | null,
			currency,
			id: person.id,
			name: person.name,
		}));
	});
	const grouped = new Map<
		string,
		ReturnType<typeof normalizeDebtLedgerPerson<(typeof people)[number]>> & {
			balances: { currency: string; amount: number }[];
		}
	>();
	for (const row of people) {
		const person = grouped.get(row.id) ?? { ...normalizeDebtLedgerPerson(row), balance: 0, balances: [] };
		person.balances.push({ amount: Number(row.balance), currency: row.currency });
		if (row.currency === "BRL") person.balance = Number(row.balance);
		grouped.set(row.id, person);
	}
	return [...grouped.values()];
}

export async function getPersonEventPage(
	userId: string,
	personId: string,
	cursorValue?: string,
	pageLimit = 50,
	previewPerson?: { contactId: null; id: string; invitationId: string },
	actorId = userId,
) {
	const person = previewPerson ?? (await getOwnedDebtPerson(personId, userId));
	const connection = await getContactConnection(person.contactId);
	const sharedConnection = connection?.status === "ACCEPTED" || connection?.status === "ENDED";
	const connectionId = sharedConnection ? connection!.id : null;
	const endedConnectionId = connection?.status === "ENDED" ? connection.id : null;
	const filterHash = paginationFilterHash(userId, {
		actorId,
		connectionId,
		invitationId: previewPerson?.invitationId,
		personId,
	});
	const cursor = decodePaginationCursor(cursorValue, filterHash, isDebtEventCursor);
	// Only the raw columns are selected here; the viewer-relative effect and the per-event description/time
	// CASE/COALESCE logic are applied below because the builder has no CASE/COALESCE/NULLIF.
	const creator = db.sql.public.user.select("id", "name").as("creator");
	const transactionLink = db.sql.public.DebtTransactionLink.select(
		"eventId",
		"isCreator",
		"transactionId",
	).as("transactionLink");
	const sourceTransaction = db.sql.public.Transaction.select("id", "description", "time", "type").as(
		"sourceTransaction",
	);
	const purchaseLink = db.sql.public.DebtPurchaseLink.select("creditPurchaseId", "eventId", "isCreator").as(
		"purchaseLink",
	);
	const purchaseReference = db.sql.public.CreditEntryReference.select("id", "purchaseId", "refundId").as(
		"purchaseReference",
	);
	const purchase = db.sql.public.CreditPurchaseRecord.select("id", "description", "storeName", "time").as(
		"purchase",
	);
	const refund = db.sql.public.CreditRefundRecord.select("id", "time").as("refund");
	const loan = db.sql.public.Loan.select("debtEventId", "storeName").as("loan");
	const purchaseSplit = db.sql.public.DebtSplit.select("creditPurchaseId", "id", "userId").as(
		"purchaseSplit",
	);
	const purchaseParticipant = db.sql.public.DebtSplitParticipant.select(
		"debtPersonId",
		"debtSplitId",
		"description",
	).as("purchaseParticipant");
	const cursorDate = cursor?.date ? cursor.date.slice(0, 10) : null;
	const cursorId = cursor?.id ?? "";
	const rows = await queryRows(
		db.sql.public.DebtEvent.innerJoin(creator, (fields, functions) =>
			functions.eq(fields.creator.id, fields.DebtEvent.createdByUserId),
		)
			.outerLeftJoin(transactionLink, (fields, functions) =>
				functions.and(
					functions.eq(fields.transactionLink.eventId, fields.DebtEvent.id),
					functions.eq(fields.transactionLink.isCreator, true),
				),
			)
			.outerLeftJoin(sourceTransaction, (fields, functions) =>
				functions.eq(fields.sourceTransaction.id, fields.transactionLink.transactionId),
			)
			.outerLeftJoin(purchaseLink, (fields, functions) =>
				functions.and(
					functions.eq(fields.purchaseLink.eventId, fields.DebtEvent.id),
					functions.eq(fields.purchaseLink.isCreator, true),
				),
			)
			.outerLeftJoin(purchaseReference, (fields, functions) =>
				functions.eq(fields.purchaseReference.id, fields.purchaseLink.creditPurchaseId),
			)
			.outerLeftJoin(purchase, (fields, functions) =>
				functions.eq(fields.purchase.id, fields.purchaseReference.purchaseId),
			)
			.outerLeftJoin(refund, (fields, functions) =>
				functions.eq(fields.refund.id, fields.purchaseReference.refundId),
			)
			.outerLeftJoin(loan, (fields, functions) =>
				functions.eq(fields.loan.debtEventId, fields.DebtEvent.id),
			)
			.outerLeftJoin(purchaseSplit, (fields, functions) =>
				functions.and(
					functions.eq(fields.purchaseSplit.creditPurchaseId, fields.purchase.id),
					functions.eq(fields.purchaseSplit.userId, fields.DebtEvent.createdByUserId),
				),
			)
			.outerLeftJoin(purchaseParticipant, (fields, functions) =>
				functions.and(
					functions.eq(fields.purchaseParticipant.debtSplitId, fields.purchaseSplit.id),
					functions.eq(fields.purchaseParticipant.debtPersonId, fields.DebtEvent.debtPersonId),
				),
			)
			.select(fields => ({
				amount: fields.DebtEvent.amount,
				createdByName: fields.creator.name,
				createdByUserId: fields.DebtEvent.createdByUserId,
				currency: fields.DebtEvent.currency,
				date: fields.DebtEvent.date,
				description: fields.DebtEvent.description,
				dueDate: fields.DebtEvent.dueDate,
				effect: fields.DebtEvent.effect,
				id: fields.DebtEvent.id,
				kind: fields.DebtEvent.kind,
				loanStoreName: fields.loan.storeName,
				participantDescription: fields.purchaseParticipant.description,
				purchaseDescription: fields.purchase.description,
				purchaseId: fields.purchase.id,
				purchaseStoreName: fields.purchase.storeName,
				purchaseTime: fields.purchase.time,
				refundTime: fields.refund.time,
				sourceDescription: fields.sourceTransaction.description,
				sourceTime: fields.sourceTransaction.time,
				sourceType: fields.sourceTransaction.type,
			}))
			.where((fields, functions) =>
				functions.and(
					endedConnectionId
						? functions.or(
								functions.eq(fields.DebtEvent.connectionId, endedConnectionId),
								functions.eq(fields.DebtEvent.debtPersonId, personId),
							)
						: connectionId
							? functions.eq(fields.DebtEvent.connectionId, connectionId)
							: functions.eq(fields.DebtEvent.debtPersonId, personId),
					functions.eq(fields.DebtEvent.deletedAt, null),
					...(cursorId
						? [
								cursorDate === null
									? functions.and(
											functions.eq(fields.DebtEvent.date, null),
											functions.lt(fields.DebtEvent.id, cursorId),
										)
									: functions.or(
											functions.eq(fields.DebtEvent.date, null),
											functions.lt(fields.DebtEvent.date, cursorDate),
											functions.and(
												functions.eq(fields.DebtEvent.date, cursorDate),
												functions.lt(fields.DebtEvent.id, cursorId),
											),
										),
							]
						: []),
				),
			)
			.orderBy(fields => fields.DebtEvent.date, { direction: "desc", nulls: "last" })
			.orderBy(fields => fields.DebtEvent.id, { direction: "desc" })
			.limit(pageLimit + 1)
			.build(),
	);
	const hasMore = rows.length > pageLimit;
	const dateOnly = (value: null | string) => (value ? new Date(`${value}T00:00:00.000Z`) : null);
	const pageRows = rows.slice(0, pageLimit);
	const purchaseIds = [...new Set(pageRows.flatMap(row => (row.purchaseId ? [row.purchaseId] : [])))];
	const installmentCounts = new Map<string, number>();
	if (purchaseIds.length) {
		const installments = await queryRows(
			db.sql.public.CreditInstallmentPlan.select("purchaseId")
				.where((fields, functions) => functions.in(fields.purchaseId, purchaseIds))
				.build(),
		);
		for (const { purchaseId } of installments)
			installmentCounts.set(purchaseId, (installmentCounts.get(purchaseId) ?? 0) + 1);
	}
	// Whoever works on this ledger (its owner, or a recipient with an everything/edit rule) may change the
	// manual debts the ledger owner may change: their own and those of creators who let them edit everything.
	const actorCanEdit = !previewPerson && (await hasDebtShare(userId, actorId, "EDIT"));
	// Received data is never re-shared: through someone else's ledger only that owner's own debts are editable.
	const editableCreators =
		actorCanEdit && actorId === userId
			? await listEditableDebtCreators(
					userId,
					pageRows.map(row => row.createdByUserId),
				)
			: new Set<string>();
	const items = pageRows.map(row => {
		const createdByMe = row.createdByUserId === userId;
		const installments = row.purchaseId ? (installmentCounts.get(row.purchaseId) ?? 0) : 0;
		const installmentAmount =
			installments > 1
				? fromMinorUnits(
						Math.round(toMinorUnits(Number(row.amount), row.currency, 0) / installments),
						row.currency,
					)
				: null;
		const isIncome = row.sourceType === "INCOME";
		const description = isIncome
			? row.sourceDescription
			: row.purchaseId
				? row.participantDescription || row.purchaseDescription || row.purchaseStoreName || "Compra"
				: row.description || row.sourceDescription || null;
		return {
			amount: Number(row.amount),
			canEdit:
				actorCanEdit &&
				row.kind === "ORIGIN" &&
				(createdByMe || editableCreators.has(row.createdByUserId)),
			createdByMe,
			createdByName: row.createdByName,
			createdByUserId: row.createdByUserId,
			currency: row.currency,
			date: dateOnly(row.date),
			description: description ?? null,
			dueDate: dateOnly(row.dueDate),
			effect: createdByMe ? Number(row.effect) : 0 - Number(row.effect),
			id: row.id,
			installmentAmount,
			installments: installmentAmount === null ? null : installments,
			kind: row.kind as DebtEventType,
			storeCredit: Boolean(row.loanStoreName?.trim()),
			time: row.sourceTime ?? row.refundTime ?? row.purchaseTime ?? null,
		};
	});
	const last = items.at(-1);
	return {
		hasMore,
		items,
		nextCursor:
			hasMore && last
				? encodePaginationCursor({
						filterHash,
						value: { date: last.date?.toISOString() ?? null, id: last.id },
					})
				: null,
	};
}

export async function getInvitationPreview(
	connectionId: string,
	contactId: string,
	requesterId: string,
	viewerId: string,
	cursor?: string,
	limit = 50,
) {
	const people = await queryRows(
		db.sql.public.DebtPerson.select("id")
			.where((fields, functions) =>
				functions.and(
					functions.eq(fields.contactId, contactId),
					functions.eq(fields.userId, requesterId),
					functions.eq(fields.hiddenAt, null),
				),
			)
			.orderBy("id", { direction: "asc" })
			.build(),
	);
	// Signed numeric(20,6) SUM computed exactly in PostgreSQL, as in the original query.
	const totals = people.length
		? await queryRows(
				db.sql.public.DebtEvent.select("debtPersonId", "currency")
					.where((fields, functions) =>
						functions.and(
							functions.in(
								fields.debtPersonId,
								people.map(candidate => candidate.id),
							),
							functions.eq(fields.deletedAt, null),
						),
					)
					.select((fields, functions) => ({
						balance: functions.sum(
							functions.raw`CASE WHEN ${fields.createdByUserId} = ${param(viewerId, { codecId: "sql/varchar@1" })} THEN ${fields.effect} ELSE -${fields.effect} END`.returns(
								"pg/numeric@1",
							),
						),
						eventCount: functions.count(fields.id),
					}))
					.groupBy("debtPersonId", "currency")
					.build(),
			)
		: [];
	const rows = people.flatMap(candidate => {
		const byCurrency = new Map<string, { balance: number; eventCount: number }>();
		for (const total of totals.filter(entry => entry.debtPersonId === candidate.id)) {
			byCurrency.set(total.currency, {
				balance: Number(total.balance ?? 0),
				eventCount: Number(total.eventCount),
			});
		}
		if (!byCurrency.size) byCurrency.set("BRL", { balance: 0, eventCount: 0 });
		return [...byCurrency].map(([currency, entry]) => ({
			balance: entry.balance,
			currency,
			eventCount: entry.eventCount,
			id: candidate.id,
		}));
	});
	const person = rows[0];
	if (!person)
		return { balance: 0, balances: [], eventCount: 0, hasMore: false, items: [], nextCursor: null };
	const page = await getPersonEventPage(viewerId, person.id, cursor, limit, {
		contactId: null,
		id: person.id,
		invitationId: connectionId,
	});
	return {
		balance: Number(rows.find(row => row.currency === "BRL")?.balance ?? 0),
		balances: rows
			.filter(row => Number(row.eventCount) > 0)
			.map(row => ({ amount: Number(row.balance), currency: row.currency })),
		eventCount: rows.reduce((sum, row) => sum + Number(row.eventCount), 0),
		...page,
	};
}

async function buildDebtLedger(userId: string) {
	const people = await getPeopleLedger(userId);
	const totals = people.reduce(
		(result, person) => {
			if (person.balance > 0) result.owedToMe += person.balance;
			if (person.balance < 0) result.iOwe += Math.abs(person.balance);
			result.net += person.balance;
			return result;
		},
		{ iOwe: 0, net: 0, owedToMe: 0 },
	);
	const native = new Map<string, { currency: string; iOwe: number; net: number; owedToMe: number }>();
	for (const person of people)
		for (const balance of person.balances) {
			const total = native.get(balance.currency) ?? {
				currency: balance.currency,
				iOwe: 0,
				net: 0,
				owedToMe: 0,
			};
			total.net += balance.amount;
			if (balance.amount > 0) total.owedToMe += balance.amount;
			if (balance.amount < 0) total.iOwe -= balance.amount;
			native.set(balance.currency, total);
		}
	return {
		people,
		totals,
		totalsByCurrency: [...native.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
	};
}

async function inviteDebtConnection(
	userId: string,
	person: { contactId: string | null; id: string },
	recipient: { email: string; id: string; name: string },
) {
	if (await hasAcceptedConnection(person.contactId))
		throw new HttpException("Esta pessoa já está associada a uma conta Zaimu", 409);
	const contact = await ensurePairContact(userId, recipient.id);
	const existing = await queryFirst(
		db.sql.public.DebtConnection.select("id", "requesterId", "recipientId", "contactId", "status")
			.where((fields, functions) => functions.eq(fields.contactId, contact.id))
			.limit(1)
			.build(),
	);
	if (existing?.status === "ACCEPTED") throw new HttpException("Contas já associadas", 409);
	if (existing?.status === "PENDING") {
		await executeStatement(
			db.sql.public.DebtPerson.update({ contactId: contact.id, updatedAt: new Date() })
				.where((fields, functions) => functions.eq(fields.id, person.id))
				.build(),
		);
		return { ...existing, status: existing.status as DebtConnectionState };
	}
	const connection = existing
		? await queryFirst(
				db.sql.public.DebtConnection.update({
					recipientId: recipient.id,
					requesterId: userId,
					respondedAt: null,
					status: "PENDING",
					updatedAt: new Date(),
				})
					.where((fields, functions) => functions.eq(fields.id, existing.id))
					.returning("id", "requesterId", "recipientId", "contactId", "status")
					.build(),
			)
		: await queryFirst(
				db.sql.public.DebtConnection.insert([
					{ contactId: contact.id, recipientId: recipient.id, requesterId: userId },
				])
					.returning("id", "requesterId", "recipientId", "contactId", "status")
					.build(),
			);
	if (!connection) throw new HttpException("Convite não criado", 500);
	await executeStatement(
		db.sql.public.DebtPerson.update({ contactId: contact.id, updatedAt: new Date() })
			.where((fields, functions) => functions.eq(fields.id, person.id))
			.build(),
	);
	const requester = await queryFirst(
		db.sql.public.user
			.select("name")
			.where((fields, functions) => functions.eq(fields.id, userId))
			.limit(1)
			.build(),
	);
	await notifyDebtConnection(recipient.id, connection.id, "PENDING");
	await sendDebtInvitationEmail({
		recipientEmail: recipient.email,
		requesterName: requester?.name ?? "Uma pessoa no Zaimu",
	});
	return {
		...connection,
		recipientName: recipient.name,
		status: connection.status as DebtConnectionState,
	};
}

export const DebtsController = new Elysia({ prefix: "/debts" })
	.get(
		"/",
		async ({ request, set }) => {
			const userId = await requireUserId(request);
			const cached = await distributedCache.remember(userId, "debts:overview", { version: 3 }, () =>
				buildDebtLedger(userId),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			return cached.value;
		},
		{ detail: { operationId: "getDebts", tags: ["Debts"] }, response: DebtLedgerReturn },
	)
	.get(
		"/people/:id/events",
		async ({ params, query, request, set }) => {
			const userId = await requireUserId(request);
			const limit = Math.min(query.limit ?? 50, 100);
			const cached = await distributedCache.remember(
				userId,
				"debts:events",
				{ cursor: query.cursor, limit, personId: params.id, version: 2 },
				() => getPersonEventPage(userId, params.id, query.cursor, limit),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			return cached.value;
		},
		{
			detail: { operationId: "getDebtsPeopleByIdEvents", tags: ["Debts"] },
			params: PersonIdParams,
			query: t.Object({
				cursor: t.Optional(t.String()),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
			}),
			response: DebtEventPageReturn,
		},
	)
	.get(
		"/owners/:ownerId/ledger",
		async ({ params, request, set }) => {
			const ownerId = await requireDebtLedgerOwner(
				await requireUserId(request),
				params.ownerId,
				"VIEW",
			);
			const cached = await distributedCache.remember(ownerId, "debts:overview", { version: 3 }, () =>
				buildDebtLedger(ownerId),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			return cached.value;
		},
		{
			detail: { operationId: "getDebtsOwnersByOwnerIdLedger", tags: ["Debts"] },
			params: t.Object({ ownerId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: DebtLedgerReturn,
		},
	)
	.get(
		"/owners/:ownerId/people/:id/events",
		async ({ params, query, request, set }) => {
			const actorId = await requireUserId(request);
			const ownerId = await requireDebtLedgerOwner(actorId, params.ownerId, "VIEW");
			const limit = Math.min(query.limit ?? 50, 100);
			const cached = await distributedCache.remember(
				ownerId,
				"debts:events",
				{ actorId, cursor: query.cursor, limit, personId: params.id, version: 2 },
				() => getPersonEventPage(ownerId, params.id, query.cursor, limit, undefined, actorId),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			return cached.value;
		},
		{
			detail: { operationId: "getDebtsOwnersByOwnerIdPeopleByIdEvents", tags: ["Debts"] },
			params: t.Object({
				id: t.String({ maxLength: 36, minLength: 1 }),
				ownerId: t.String({ maxLength: 36, minLength: 1 }),
			}),
			query: t.Object({
				cursor: t.Optional(t.String()),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
			}),
			response: DebtEventPageReturn,
		},
	)
	.get(
		"/summary",
		async ({ request, set }) => {
			const userId = await requireUserId(request);
			// Same inputs and invalidation as the debts overview, which reads this ledger.
			const cached = await distributedCache.remember(
				userId,
				"debts:overview",
				{ version: 3, view: "summary" },
				() => getPeopleLedger(userId),
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			return cached.value;
		},
		{ detail: { operationId: "getDebtsSummary", tags: ["Debts"] }, response: DebtSummaryReturn },
	)
	.get(
		"/invitations",
		async ({ request }) => {
			const userId = await requireUserId(request);
			const requester = db.sql.public.user.select("id", "name", "email").as("requester");
			const recipient = db.sql.public.user.select("id", "name", "email").as("recipient");
			const invitations = await queryRows(
				db.sql.public.DebtConnection.innerJoin(requester, (fields, functions) =>
					functions.eq(fields.DebtConnection.requesterId, fields.requester.id),
				)
					.innerJoin(recipient, (fields, functions) =>
						functions.eq(fields.DebtConnection.recipientId, fields.recipient.id),
					)
					.select(fields => ({
						createdAt: fields.DebtConnection.createdAt,
						id: fields.DebtConnection.id,
						recipientId: fields.DebtConnection.recipientId,
						recipientName: fields.recipient.name,
						requesterId: fields.DebtConnection.requesterId,
						requesterName: fields.requester.name,
						status: fields.DebtConnection.status,
					}))
					.where((fields, functions) =>
						functions.or(
							functions.eq(fields.DebtConnection.requesterId, userId),
							functions.eq(fields.DebtConnection.recipientId, userId),
						),
					)
					.orderBy(fields => fields.DebtConnection.createdAt, { direction: "desc" })
					.build(),
			);
			return invitations.map(invitation => ({
				counterpartyName:
					invitation.requesterId === userId ? invitation.recipientName : invitation.requesterName,
				createdAt: invitation.createdAt,
				direction: invitation.requesterId === userId ? ("SENT" as const) : ("RECEIVED" as const),
				id: invitation.id,
				status: invitation.status as DebtConnectionState,
			}));
		},
		{
			detail: { operationId: "getDebtsInvitations", tags: ["Debts"] },
			response: t.Array(DebtInvitationReturn),
		},
	)
	.get(
		"/invitations/:id/preview",
		async ({ params, query, request, set }) => {
			const userId = await requireUserId(request);
			const cached = await distributedCache.remember(
				userId,
				"debts:events",
				{ cursor: query.cursor, invitationId: params.id, limit: query.limit ?? 50, version: 2 },
				async () => {
					const connection = await queryFirst(
						db.sql.public.DebtConnection.select(
							"id",
							"requesterId",
							"recipientId",
							"contactId",
							"status",
						)
							.where((fields, functions) =>
								functions.and(
									functions.eq(fields.id, params.id),
									functions.eq(fields.recipientId, userId),
								),
							)
							.limit(1)
							.build(),
					);
					requirePendingInvitationRecipient(connection, userId);
					return getInvitationPreview(
						connection.id,
						connection.contactId,
						connection.requesterId,
						userId,
						query.cursor,
						query.limit ?? 50,
					);
				},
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
			detail: { operationId: "getDebtsInvitationsByIdPreview", tags: ["Debts"] },
			params: PersonIdParams,
			query: t.Object({
				cursor: t.Optional(t.String()),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
			}),
			response: DebtInvitationPreviewReturn,
		},
	)

	.get(
		"/owners/:ownerId/people",
		async ({ params, request }) =>
			listDebtPeople(await requireDebtOwner(await requireUserId(request), params.ownerId)),
		{
			detail: { operationId: "getDebtsOwnersByOwnerIdPeople", tags: ["Debts"] },
			params: t.Object({ ownerId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: t.Array(t.Object({ id: t.String(), name: t.String() })),
		},
	)
	.post(
		"/owners/:ownerId/people",
		async ({ body, params, request }) => {
			const person = await findOrCreatePerson(
				await requireDebtOwner(await requireUserId(request), params.ownerId, true),
				body.name,
			);
			return { id: person.id, name: person.name };
		},
		{
			body: t.Object({ name: t.String({ maxLength: 100, minLength: 1 }) }),
			detail: { operationId: "postDebtsOwnersByOwnerIdPeople", tags: ["Debts"] },
			params: t.Object({ ownerId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: t.Object({ id: t.String(), name: t.String() }),
		},
	)
	.post(
		"/people",
		async ({ body, request }) => {
			const userId = await requireUserId(request);
			return findOrCreatePerson(userId, body.name);
		},
		{
			body: t.Object({ name: t.String({ maxLength: 100, minLength: 1 }) }),
			detail: { operationId: "postDebtsPeople", tags: ["Debts"] },
			response: DebtPersonReturn,
		},
	)
	.patch(
		"/people/:id",
		async ({ body, params, request }) => {
			const userId = await requireUserId(request);
			const person = await getOwnedDebtPerson(params.id, userId);
			const name = body.name.trim().replace(/\s+/g, " ");
			if (!name) throw new HttpException("Nome obrigatório", 400);
			const linked = await hasAcceptedConnection(person.contactId);
			if (linked && body.accountEmail !== undefined)
				throw new HttpException("A conta Zaimu associada não pode ser alterada", 409);
			const normalizedName = normalizeDebtPersonName(name);
			const unlinking = body.accountEmail === null && person.contactId !== null;
			if (unlinking) {
				const conflict = await queryRaw(
					`SELECT 1 FROM "DebtPerson" WHERE "userId"=$1 AND "normalizedName"=$2 AND "contactId" IS NULL AND "id"<>$3 LIMIT 1`,
					[userId, normalizedName, person.id],
				);
				if (conflict.length)
					throw new HttpException("Já existe uma pessoa com este nome nas dívidas", 409);
			}
			if (person.contactId && !unlinking) {
				// The nickname lives on the Contact; editing the linked debt person edits the contact alias.
				await updateContactAliasForUser(userId, person.contactId, name);
				await executeStatement(
					db.sql.public.DebtPerson.update({ name, normalizedName, updatedAt: new Date() })
						.where((fields, functions) => functions.eq(fields.id, person.id))
						.build(),
				);
			} else
				await executeStatement(
					db.sql.public.DebtPerson.update({
						contactId: unlinking ? null : person.contactId,
						name,
						normalizedName,
						updatedAt: new Date(),
					})
						.where((fields, functions) => functions.eq(fields.id, person.id))
						.build(),
				);
			return { success: true };
		},
		{
			body: t.Object({
				accountEmail: t.Optional(t.Union([t.String({ format: "email", maxLength: 320 }), t.Null()])),
				name: t.String({ maxLength: 100, minLength: 1 }),
			}),
			detail: { operationId: "patchDebtsPeopleById", tags: ["Debts"] },
			params: PersonIdParams,
			response: DebtSuccessReturn,
		},
	)
	.post(
		"/people/:id/invite",
		async ({ body, params, request }) => {
			const userId = await requireUserId(request);
			const person = await getOwnedDebtPerson(params.id, userId);
			if (await hasAcceptedConnection(person.contactId))
				throw new HttpException("Esta pessoa já está associada a uma conta Zaimu", 409);
			const recipient = await queryFirst(
				db.sql.public.user
					.select("id", "name", "email", "emailVerified")
					.where((fields, functions) => functions.eq(fields.email, body.email.trim().toLowerCase()))
					.limit(1)
					.build(),
			);
			if (!recipient?.emailVerified) throw new HttpException("Conta Zaimu não encontrada", 404);
			if (recipient.id === userId)
				throw new HttpException("Você não pode associar sua própria conta", 400);
			return inviteDebtConnection(userId, person, recipient);
		},
		{
			body: t.Object({ email: t.String({ format: "email", maxLength: 320 }) }),
			detail: { operationId: "postDebtsPeopleByIdInvite", tags: ["Debts"] },
			params: PersonIdParams,
			response: DebtConnectionReturn,
		},
	)
	.post(
		"/contacts/:contactId/invite",
		async ({ params, request }) => {
			const userId = await requireUserId(request);
			const contact = await getAcceptedContactForUser(userId, params.contactId);
			const recipient = await queryFirst(
				db.sql.public.user
					.select("id", "name", "email", "emailVerified")
					.where((fields, functions) => functions.eq(fields.id, contact.otherUserId))
					.limit(1)
					.build(),
			);
			if (!recipient?.emailVerified) throw new HttpException("Conta Zaimu não encontrada", 404);
			const person = await findOrCreatePerson(userId, recipient.name || "Usuário Zaimu");
			return inviteDebtConnection(userId, person, recipient);
		},
		{
			detail: { operationId: "postDebtsContactsByContactIdInvite", tags: ["Debts"] },
			params: t.Object({ contactId: t.String({ maxLength: 36, minLength: 1 }) }),
			response: DebtConnectionReturn,
		},
	)
	.post(
		"/invitations/:id/accept",
		async ({ body, params, request }) => {
			const userId = await requireUserId(request);
			const connection = await queryFirst(
				db.sql.public.DebtConnection.select("id", "requesterId", "recipientId", "contactId", "status")
					.where((fields, functions) =>
						functions.and(
							functions.eq(fields.id, params.id),
							functions.eq(fields.recipientId, userId),
						),
					)
					.limit(1)
					.build(),
			);
			if (connection?.status !== "PENDING") throw new HttpException("Convite não encontrado", 404);
			const requester = await queryFirst(
				db.sql.public.user
					.select("name")
					.where((fields, functions) => functions.eq(fields.id, connection.requesterId))
					.limit(1)
					.build(),
			);
			const recipientPerson = body.personId
				? await getOwnedDebtPerson(body.personId, userId)
				: await findOrCreatePerson(userId, requester?.name ?? "Usuário Zaimu");
			await executeStatement(
				db.sql.public.DebtPerson.update({ contactId: connection.contactId, updatedAt: new Date() })
					.where((fields, functions) => functions.eq(fields.id, recipientPerson.id))
					.build(),
			);
			const connectedPeople = await queryRows(
				db.sql.public.DebtPerson.select("id")
					.where((fields, functions) => functions.eq(fields.contactId, connection.contactId))
					.build(),
			);
			if (connectedPeople.length) {
				await executeStatement(
					db.sql.public.DebtEvent.update({ connectionId: connection.id, updatedAt: new Date() })
						.where((fields, functions) =>
							functions.in(
								fields.debtPersonId,
								connectedPeople.map(person => person.id),
							),
						)
						.build(),
				);
			}
			await executeStatement(
				db.sql.public.DebtConnection.update({
					respondedAt: new Date(),
					status: "ACCEPTED",
					updatedAt: new Date(),
				})
					.where((fields, functions) => functions.eq(fields.id, connection.id))
					.build(),
			);
			await ensureAcceptedContact(connection.requesterId, connection.recipientId);
			await clearPendingDebtConnectionNotification(userId, connection.id);
			await notifyDebtConnection(connection.requesterId, connection.id, "ACCEPTED");
			return { success: true };
		},
		{
			body: t.Object({ personId: t.Optional(t.String({ maxLength: 36, minLength: 1 })) }),
			detail: { operationId: "postDebtsInvitationsByIdAccept", tags: ["Debts"] },
			params: PersonIdParams,
			response: DebtSuccessReturn,
		},
	)
	.post(
		"/invitations/:id/decline",
		async ({ params, request }) => {
			const userId = await requireUserId(request);
			const updated = await queryFirst(
				db.sql.public.DebtConnection.update({
					respondedAt: new Date(),
					status: "DECLINED",
					updatedAt: new Date(),
				})
					.where((fields, functions) =>
						functions.and(
							functions.eq(fields.id, params.id),
							functions.eq(fields.recipientId, userId),
						),
					)
					.returning("id", "contactId")
					.build(),
			);
			if (!updated) throw new HttpException("Convite não encontrado", 404);
			await clearPendingDebtConnectionNotification(userId, updated.id);
			await refreshContactStatus(updated.contactId);
			const declined = await getConnection(updated.id);
			if (declined) await notifyDebtConnection(declined.requesterId, declined.id, "DECLINED");
			return { success: true };
		},
		{
			detail: { operationId: "postDebtsInvitationsByIdDecline", tags: ["Debts"] },
			params: PersonIdParams,
			response: DebtSuccessReturn,
		},
	)
	.post(
		"/events",
		async ({ body, request }) => {
			const actorId = await requireUserId(request);
			// On another person's ledger the debt is theirs: they are its creator and see it from their side.
			const userId = await requireDebtLedgerOwner(actorId, body.ownerId, "EDIT");
			const split =
				body.debtSplit ??
				(body.personId
					? {
							mode: "SHARES" as const,
							ownerShares: null,
							participants: [{ debtPersonId: body.personId, shares: 1 }],
						}
					: undefined);
			if (!split) throw new HttpException("Informe ao menos uma pessoa", 400);
			const currency = await assertSupportedCurrency(
				body.currency ?? (await defaultCurrency(actorId, request.headers.get("X-Currency"))),
			);
			const calculated = calculateDebtSplitOrThrow(body.amount, split, currency);
			await Promise.all(
				calculated.participants.map(participant =>
					getOwnedDebtPerson(participant.debtPersonId, userId),
				),
			);
			return Promise.all(
				calculated.participants.map(participant =>
					createDebtEvent({
						amount: participant.amount,
						createdByUserId: userId,
						currency,
						date: body.date,
						debtPersonId: participant.debtPersonId,
						description: body.description,
						dueDate: body.dueDate,
						effect: body.isOwedToMe ? participant.amount : -participant.amount,
						kind: "ORIGIN",
					}),
				),
			);
		},
		{
			body: t.Object({
				amount: t.Number({ exclusiveMinimum: 0 }),
				currency: t.Optional(t.String({ pattern: "^[A-Z]{3}$" })),
				date: t.Optional(t.Nullable(t.String())),
				debtSplit: t.Optional(DebtSplitInputDTO),
				description: t.Optional(t.String({ maxLength: 1000 })),
				dueDate: t.Optional(t.String()),
				isOwedToMe: t.Boolean(),
				/** Ledger owner the debt is created for; defaults to the signed-in user. */
				ownerId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				personId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
			}),
			detail: { operationId: "postDebtsEvents", tags: ["Debts"] },
			response: DebtMutationEventsReturn,
		},
	)
	.post(
		"/",
		async ({ body, request }) => {
			const userId = await requireUserId(request);
			const person = await findOrCreatePerson(userId, body.personName);
			return createDebtEvent({
				amount: body.amount,
				createdByUserId: userId,
				currency: await assertSupportedCurrency(
					body.currency ?? (await defaultCurrency(userId, request.headers.get("X-Currency"))),
				),
				date: body.date,
				debtPersonId: person.id,
				description: body.description,
				dueDate: body.dueDate,
				effect: (body.isOwedToMe ?? true) ? body.amount : -body.amount,
				kind: "ORIGIN",
			});
		},
		{
			body: t.Object({
				amount: t.Number({ exclusiveMinimum: 0 }),
				currency: t.Optional(t.String({ pattern: "^[A-Z]{3}$" })),
				date: t.Optional(t.Nullable(t.String())),
				description: t.Optional(t.String({ maxLength: 1000 })),
				dueDate: t.Optional(t.String()),
				isOwedToMe: t.Optional(t.Boolean()),
				personName: t.String({ maxLength: 100, minLength: 1 }),
			}),
			detail: { operationId: "postDebts", tags: ["Debts"] },
			response: DebtMutationEventReturn,
		},
	)
	.patch(
		"/events/:eventId",
		async ({ body, params, request }) => {
			// `userId` is whose ledger (and point of view) the edit happens in: the signed-in user or an owner who shares.
			const actorId = await requireUserId(request);
			const userId = await requireDebtLedgerOwner(actorId, body.ownerId, "EDIT");
			const event = await getAccessibleDebtEvent(params.eventId, userId);
			if (
				!(await canEditDebtEvent(userId, event)) ||
				(userId !== actorId && event.createdByUserId !== userId)
			)
				throw new HttpException("Sem permissão para editar este lançamento manual", 403);
			const ownEvent = event.createdByUserId === userId;
			// Another creator's debt stays in that creator's ledger and keeps its link to this ledger.
			if (!ownEvent && body.personId && body.personId !== event.debtPersonId)
				throw new HttpException(
					"A pessoa de uma dívida criada por outra conta não pode ser alterada",
					403,
				);
			const personId = (ownEvent ? body.personId : undefined) ?? event.debtPersonId;
			if (!personId) throw new HttpException("Pessoa da dívida não encontrada", 404);
			const resolvedConnectionId = ownEvent
				? (await resolveDebtPersonConnection(personId, userId)).connectionId
				: event.connectionId;
			const connectionId =
				resolvedConnectionId ??
				(ownEvent && personId === event.debtPersonId ? event.connectionId : undefined);
			const amount = body.amount ?? Number(event.amount);
			if (body.currency && body.currency !== event.currency)
				throw new HttpException("Moeda do lançamento existente não pode ser alterada", 409);
			try {
				toMinorUnits(amount, event.currency, 1);
			} catch {
				throw new HttpException("Valor incompatível com a moeda", 400);
			}
			// The stored effect is from the creator's side; `isOwedToMe` is from the editing ledger's side.
			const direction = Number(event.effect) >= 0 ? 1 : -1;
			const side = ownEvent ? 1 : -1;
			const updated = await queryFirst(
				db.sql.public.DebtEvent.update({
					amount: String(amount),
					connectionId: connectionId ?? null,
					date: body.date === undefined ? event.date : (body.date ?? null),
					debtPersonId: personId,
					description: body.description,
					dueDate: body.dueDate ?? null,
					effect: String(
						(body.isOwedToMe === undefined ? direction : (body.isOwedToMe ? 1 : -1) * side) *
							amount,
					),
					updatedAt: new Date(),
				})
					.where((fields, functions) => functions.eq(fields.id, event.id))
					.returning(
						"id",
						"amount",
						"currency",
						"effect",
						"date",
						"description",
						"kind",
						"debtPersonId",
					)
					.build(),
			);
			return updated
				? {
						...updated,
						date: updated.date ? new Date(updated.date) : null,
						kind: updated.kind as DebtEventType,
					}
				: updated;
		},
		{
			body: t.Object({
				amount: t.Optional(t.Number({ exclusiveMinimum: 0 })),
				currency: t.Optional(t.String({ pattern: "^[A-Z]{3}$" })),
				date: t.Optional(t.Nullable(t.String())),
				description: t.Optional(t.String({ maxLength: 1000 })),
				dueDate: t.Optional(t.String()),
				isOwedToMe: t.Optional(t.Boolean()),
				/** Ledger owner editing from their side; defaults to the signed-in user. */
				ownerId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
				personId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
			}),
			detail: { operationId: "patchDebtsEventsByEventId", tags: ["Debts"] },
			params: EventIdParams,
			response: DebtMutationEventReturn,
		},
	)
	.delete(
		"/people/:id",
		async ({ params, request }) => {
			const userId = await requireUserId(request);
			const person = await getOwnedDebtPerson(params.id, userId);
			await executeStatement(
				db.sql.public.DebtPerson.update({ hiddenAt: new Date(), updatedAt: new Date() })
					.where((fields, functions) => functions.eq(fields.id, params.id))
					.build(),
			);
			return { success: true };
		},
		{
			detail: { operationId: "deleteDebtsPeopleById", tags: ["Debts"] },
			params: PersonIdParams,
			response: DebtSuccessReturn,
		},
	)
	.delete(
		"/events/:eventId",
		async ({ params, query, request }) => {
			const actorId = await requireUserId(request);
			const userId = await requireDebtLedgerOwner(actorId, query.ownerId, "EDIT");
			const event = await getAccessibleDebtEvent(params.eventId, userId);
			if (
				!(await canEditDebtEvent(userId, event)) ||
				(userId !== actorId && event.createdByUserId !== userId)
			)
				throw new HttpException("Sem permissão para excluir este lançamento manual", 403);
			await executeStatement(
				db.sql.public.DebtEvent.update({ deletedAt: new Date(), updatedAt: new Date() })
					.where((fields, functions) => functions.eq(fields.id, event.id))
					.build(),
			);
			return { success: true };
		},
		{
			detail: { operationId: "deleteDebtsEventsByEventId", tags: ["Debts"] },
			params: EventIdParams,
			query: t.Object({ ownerId: t.Optional(t.String({ maxLength: 36, minLength: 1 })) }),
			response: DebtSuccessReturn,
		},
	);
