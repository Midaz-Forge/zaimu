import { sendEmail } from "~/modules/auth/email";
import { createEventEnvelope } from "~/shared/application/events";
import { HttpException } from "~/shared/errors";
import { PostgresOutbox } from "~/shared/infra/outbox";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type { ContactReturn } from "../infra/ContactsDTO";
import { lockPair, revokeDataShare } from "./data-shares";

/**
 * The root association between two people. Every data share and shared-debt connection belongs to one of these
 * rows; the contact exposes no financial data by itself. Nicknames live only here.
 */
interface ContactPairRow {
	[key: string]: unknown;
	directInviteById: string | null;
	id: string;
	recipientAlias: string | null;
	recipientId: string;
	requesterAlias: string | null;
	requesterId: string;
	respondedAt: string | null;
	status: "ACCEPTED" | "DECLINED" | "PENDING" | "REVOKED";
}
interface ContactRow extends Record<string, unknown> {
	accountName: string;
	createdAt: string;
	debtConnectionId: string | null;
	debtConnectionStatus: string | null;
	debtDirection: "RECEIVED" | "SENT" | null;
	direction: "RECEIVED" | "SENT";
	email: string;
	id: string;
	image: string | null;
	name: string;
	personId: string;
	requesterId: string;
	status: "ACCEPTED" | "PENDING";
}

const outbox = new PostgresOutbox();
const pairSql = `(("requesterId"=$1 AND "recipientId"=$2) OR ("requesterId"=$2 AND "recipientId"=$1))`;

const contactColumns = `"id","requesterId","recipientId","status","directInviteById","requesterAlias","recipientAlias","respondedAt"`;

async function getPairContact(firstId: string, secondId: string): Promise<ContactPairRow | undefined> {
	const rows = await queryRaw<ContactPairRow>(
		`SELECT ${contactColumns} FROM "Contact" WHERE ${pairSql} LIMIT 1`,
		[firstId, secondId],
	);
	return rows[0];
}

async function getContactById(contactId: string): Promise<ContactPairRow | undefined> {
	const rows = await queryRaw<ContactPairRow>(
		`SELECT ${contactColumns} FROM "Contact" WHERE "id"=$1 LIMIT 1`,
		[contactId],
	);
	return rows[0];
}

/**
 * Returns the pair's Contact for a flow invitation (share or shared debt), creating it or reviving an ended
 * relation. A pending or accepted Contact is kept untouched.
 */
export async function ensurePairContact(
	initiatorId: string,
	otherId: string,
	options: { direct?: boolean } = {},
): Promise<ContactPairRow> {
	const existing = await getPairContact(initiatorId, otherId);
	const direct = options.direct ?? false;
	if (!existing) {
		const id = crypto.randomUUID();
		await queryRaw(
			`INSERT INTO "Contact" ("id","requesterId","recipientId","status","directInviteById") VALUES ($1,$2,$3,'PENDING',$4)`,
			[id, initiatorId, otherId, direct ? initiatorId : null],
		);
		return (await getContactById(id))!;
	}
	if (existing.status === "ACCEPTED") return existing;
	if (existing.status === "PENDING") {
		if (!direct) return existing;
		if (existing.requesterId === initiatorId) {
			if (existing.directInviteById === initiatorId) return existing;
			await queryRaw(`UPDATE "Contact" SET "directInviteById"=$2 WHERE "id"=$1`, [
				existing.id,
				initiatorId,
			]);
			return (await getContactById(existing.id))!;
		}
		await queryRaw(
			`UPDATE "Contact" SET "requesterId"=$2,"recipientId"=$3,"requesterAlias"=$4,"recipientAlias"=$5,"directInviteById"=$6 WHERE "id"=$1`,
			[
				existing.id,
				existing.recipientId,
				existing.requesterId,
				existing.recipientAlias,
				existing.requesterAlias,
				initiatorId,
			],
		);
		return (await getContactById(existing.id))!;
	}
	const swap = existing.requesterId !== initiatorId;
	await queryRaw(
		`UPDATE "Contact" SET "requesterId"=$2,"recipientId"=$3,"requesterAlias"=$4,"recipientAlias"=$5,"status"='PENDING',"respondedAt"=NULL,"directInviteById"=$6 WHERE "id"=$1`,
		[
			existing.id,
			swap ? existing.recipientId : existing.requesterId,
			swap ? existing.requesterId : existing.recipientId,
			swap ? existing.recipientAlias : existing.requesterAlias,
			swap ? existing.requesterAlias : existing.recipientAlias,
			direct ? initiatorId : null,
		],
	);
	return (await getContactById(existing.id))!;
}

/** Recomputes a pending Contact from its direct invitation and child flows. Accepted contacts stay accepted. */
export async function refreshContactStatus(contactId: string) {
	const [contact] = await queryRaw<ContactPairRow>(
		`SELECT ${contactColumns} FROM "Contact" WHERE "id"=$1 LIMIT 1`,
		[contactId],
	);
	if (contact?.status !== "PENDING") return contact?.status;
	const [state] = await queryRaw<{
		acceptedDebt: boolean;
		acceptedShare: boolean;
		pendingDebt: boolean;
		pendingShare: boolean;
	}>(
		`SELECT
			EXISTS(SELECT 1 FROM "DataShare" WHERE "contactId"=$1 AND "status"='ACCEPTED') AS "acceptedShare",
			EXISTS(SELECT 1 FROM "DebtConnection" WHERE "contactId"=$1 AND "status"='ACCEPTED') AS "acceptedDebt",
			EXISTS(SELECT 1 FROM "DataShare" WHERE "contactId"=$1 AND "status"='PENDING') AS "pendingShare",
			EXISTS(SELECT 1 FROM "DebtConnection" WHERE "contactId"=$1 AND "status"='PENDING') AS "pendingDebt"`,
		[contactId],
	);
	if (!state) return contact.status;
	if (state.acceptedShare || state.acceptedDebt) {
		await queryRaw(
			`UPDATE "Contact" SET "status"='ACCEPTED',"respondedAt"=COALESCE("respondedAt",now()),"directInviteById"=NULL WHERE "id"=$1`,
			[contactId],
		);
		return "ACCEPTED";
	}
	if (contact.directInviteById || state.pendingShare || state.pendingDebt) return "PENDING";
	await queryRaw(`UPDATE "Contact" SET "status"='DECLINED',"directInviteById"=NULL WHERE "id"=$1`, [
		contactId,
	]);
	return "DECLINED";
}

async function setContactStatus(contactId: string, status: ContactPairRow["status"]) {
	await queryRaw(`UPDATE "Contact" SET "status"=$2 WHERE "id"=$1`, [contactId, status]);
}

/** Any accepted flow or accepted contact lends the pair; keep one row per pair. */
export async function ensureAcceptedContact(requesterId: string, recipientId: string) {
	await lockPair(requesterId, recipientId);
	const existing = await getPairContact(requesterId, recipientId);
	if (!existing) {
		await queryRaw(
			`INSERT INTO "Contact" ("id","requesterId","recipientId","status","respondedAt") VALUES ($1,$2,$3,'ACCEPTED',now())`,
			[crypto.randomUUID(), requesterId, recipientId],
		);
		return;
	}
	if (existing.status === "ACCEPTED") return;
	if (existing.requesterId === requesterId) {
		await queryRaw(
			`UPDATE "Contact" SET "status"='ACCEPTED',"respondedAt"=COALESCE("respondedAt",now()),"directInviteById"=NULL WHERE "id"=$1`,
			[existing.id],
		);
		return;
	}
	await queryRaw(
		`UPDATE "Contact" SET "requesterId"=$2,"recipientId"=$3,"requesterAlias"=$4,"recipientAlias"=$5,"respondedAt"=COALESCE("respondedAt",now()),"status"='ACCEPTED',"directInviteById"=NULL WHERE "id"=$1`,
		[existing.id, requesterId, recipientId, existing.recipientAlias, existing.requesterAlias],
	);
}

async function writeContactAlias(contact: ContactPairRow, userId: string, alias: string | null) {
	const column = userId === contact.requesterId ? "requesterAlias" : "recipientAlias";
	await queryRaw(`UPDATE "Contact" SET "${column}"=$2 WHERE "id"=$1`, [contact.id, alias]);
}

/** Sets the nickname the user gives the contact. The alias lives only on the Contact. */
export async function updateContactAlias(userId: string, id: string, name: string | null) {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		const alias = name?.trim().replace(/\s+/g, " ") || null;
		if (alias && alias.length > 100) throw new HttpException("Apelido muito longo", 400);
		const row = await getContactById(contact.id);
		if (!row) throw new HttpException("Conhecido não encontrado", 404);
		await writeContactAlias(row, userId, alias);
		return findContact(userId, id);
	});
}

/** A debt person linked to a Contact renames that Contact's alias for the same user side. */
export async function updateContactAliasForUser(userId: string, contactId: string, name: string | null) {
	const contact = await getContactById(contactId);
	if (!contact || (contact.requesterId !== userId && contact.recipientId !== userId))
		throw new HttpException("Conhecido não encontrado", 404);
	const alias = name?.trim().replace(/\s+/g, " ") || null;
	if (alias && alias.length > 100) throw new HttpException("Apelido muito longo", 400);
	await writeContactAlias(contact, userId, alias);
}

export async function listContacts(userId: string): Promise<ContactReturn[]> {
	const rows = await queryRaw<ContactRow>(
		`SELECT contact."id",contact."status",contact."requesterId",person."id" AS "personId",
			person."name" AS "accountName",
			CASE WHEN contact."requesterId"=$1 THEN COALESCE(contact."requesterAlias",person."name") ELSE COALESCE(contact."recipientAlias",person."name") END AS "name",
			person."email",person."image",
			to_char(contact."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
			debt."id" AS "debtConnectionId",debt."status" AS "debtConnectionStatus",
			CASE WHEN debt."id" IS NULL THEN NULL WHEN debt."requesterId"=$1 THEN 'SENT' ELSE 'RECEIVED' END AS "debtDirection"
		FROM "Contact" contact
		JOIN "user" person ON person."id"=CASE WHEN contact."requesterId"=$1 THEN contact."recipientId" ELSE contact."requesterId" END
		LEFT JOIN "DebtConnection" debt ON debt."contactId"=contact."id" AND debt."status" IN ('PENDING','ACCEPTED')
		WHERE (contact."requesterId"=$1 OR contact."recipientId"=$1)
			AND (contact."status"='ACCEPTED' OR (contact."status"='PENDING' AND contact."directInviteById" IS NOT NULL))
		ORDER BY contact."createdAt" DESC,contact."id"`,
		[userId],
	);
	return rows.map(({ requesterId, debtConnectionId, debtConnectionStatus, debtDirection, ...row }) => ({
		...row,
		debtConnection:
			debtConnectionId && debtConnectionStatus && debtDirection
				? {
						direction: debtDirection,
						id: debtConnectionId,
						status: debtConnectionStatus as "ACCEPTED" | "PENDING",
					}
				: null,
		direction: requesterId === userId ? ("SENT" as const) : ("RECEIVED" as const),
	}));
}

type ContactEvent = "CONTACT_ACCEPTED" | "CONTACT_DECLINED" | "CONTACT_PENDING" | "CONTACT_REMOVED";

/** `silent` only refreshes both people's screens, without leaving a notification. */
async function notify(contactId: string, userIds: [string, string], event: ContactEvent, silent = false) {
	if (!silent)
		await queryRaw(
			`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'DATA_SHARE',$3::json)`,
			[crypto.randomUUID(), userIds[1], JSON.stringify({ contactId, event })],
		);
	await outbox.append(
		createEventEnvelope({
			aggregateId: contactId,
			aggregateType: "dataShare",
			correlationId: contactId,
			eventType: event.toLowerCase(),
			payload: {},
			userIds,
		}),
	);
}

const clearInvitationNotice = (userId: string, contactId: string) =>
	queryRaw(
		`DELETE FROM "AppNotification" WHERE "type"='DATA_SHARE' AND "userId"=$1 AND "payload"->>'contactId'=$2 AND "payload"->>'event'='CONTACT_PENDING'`,
		[userId, contactId],
	);

async function findContact(userId: string, id: string) {
	const contact = (await listContacts(userId)).find(row => row.id === id);
	if (!contact) throw new HttpException("Conhecido não encontrado", 404);
	return contact;
}

async function accept(userId: string, contactId: string, requesterId: string) {
	const row = await getContactById(contactId);
	if (!row) throw new HttpException("Conhecido não encontrado", 404);
	await queryRaw(
		`UPDATE "Contact" SET "status"='ACCEPTED',"respondedAt"=now(),"directInviteById"=NULL WHERE "id"=$1`,
		[contactId],
	);
	await clearInvitationNotice(userId, contactId);
	await notify(contactId, [userId, requesterId], "CONTACT_ACCEPTED");
	return findContact(userId, contactId);
}

export async function inviteContact(userId: string, email: string) {
	return withRawTransaction(async () => {
		const [recipient] = await queryRaw<{ email: string; id: string }>(
			`SELECT "id","email" FROM "user" WHERE lower("email")=lower($1) AND "emailVerified"=true`,
			[email.trim()],
		);
		if (!recipient)
			throw new HttpException("Informe o e-mail verificado de uma conta Zaimu existente.", 400);
		if (recipient.id === userId)
			throw new HttpException("Escolha outra conta Zaimu para adicionar.", 400);
		await lockPair(userId, recipient.id);
		const existing = await getPairContact(userId, recipient.id);
		if (existing?.status === "ACCEPTED")
			throw new HttpException("Esta pessoa já está nos seus conhecidos.", 409);
		if (existing?.status === "PENDING" && existing.requesterId === userId && existing.directInviteById)
			throw new HttpException("Você já convidou esta pessoa. Aguarde a resposta.", 409);
		// Both want the association: a pending direct invitation from the other person is the consent.
		if (
			existing?.status === "PENDING" &&
			existing.requesterId === recipient.id &&
			existing.directInviteById
		) {
			const notifiedRequester = existing.requesterId;
			const contact = await accept(userId, existing.id, notifiedRequester);
			return contact;
		}
		const contact = await ensurePairContact(userId, recipient.id, { direct: true });
		await notify(contact.id, [userId, recipient.id], "CONTACT_PENDING");
		const [requester] = await queryRaw<{ name: string | null }>(
			`SELECT "name" FROM "user" WHERE "id"=$1`,
			[userId],
		);
		const requesterName = requester?.name || "Uma pessoa no Zaimu";
		await sendEmail({
			actionLabel: "Ver convite",
			preview: `${requesterName} quer adicionar você aos conhecidos para registrar transferências entre vocês. Nenhum dado seu é compartilhado.`,
			subject: "Você recebeu um convite no Zaimu",
			to: recipient.email,
			url: `${(process.env.APP_URL ?? "http://localhost:5173").replace(/\/$/, "")}/sharing`,
		});
		return findContact(userId, contact.id);
	});
}

export async function respondContact(userId: string, id: string, action: "ACCEPTED" | "DECLINED") {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		const row = await getContactById(contact.id);
		if (!row?.directInviteById) throw new HttpException("Conhecido não encontrado", 404);
		if (contact.direction !== "RECEIVED") throw new HttpException("Conhecido não encontrado", 404);
		if (row.status === "ACCEPTED") {
			if (action === "ACCEPTED") return contact;
			throw new HttpException("Este convite já foi respondido.", 409);
		}
		if (action === "ACCEPTED") return accept(userId, id, contact.personId);
		await clearInvitationNotice(userId, id);
		await setContactStatus(id, "PENDING");
		await queryRaw(`UPDATE "Contact" SET "directInviteById"=NULL WHERE "id"=$1`, [id]);
		await refreshContactStatus(id);
		await notify(id, [userId, contact.personId], "CONTACT_DECLINED");
		return contact;
	});
}

async function endDebtConnection(contactId: string) {
	const rows = await queryRaw<{ id: string }>(
		`UPDATE "DebtConnection" SET "status"='ENDED',"updatedAt"=now() WHERE "contactId"=$1 AND "status" IN ('PENDING','ACCEPTED') RETURNING "id"`,
		[contactId],
	);
	for (const connection of rows)
		await queryRaw(
			`DELETE FROM "AppNotification" WHERE "type"='DEBT_CONNECTION' AND "payload"->>'connectionId'=$1 AND "payload"->>'status'='PENDING'`,
			[connection.id],
		);
}

/**
 * Either person ends the association. Active shares are revoked and the accepted shared-debt connection ends;
 * historical debt events stay with each ledger. The Contact row remains for history and is reused on a later invite.
 */
export async function removeContact(userId: string, id: string) {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		await clearInvitationNotice(contact.personId, id);
		if (contact.status === "ACCEPTED") {
			const shares = await queryRaw<{ id: string }>(
				`SELECT "id" FROM "DataShare" WHERE "status" IN ('PENDING','ACCEPTED') AND (("ownerId"=$1 AND "recipientId"=$2) OR ("ownerId"=$2 AND "recipientId"=$1))`,
				[userId, contact.personId],
			);
			for (const share of shares) await revokeDataShare(userId, share.id);
			await endDebtConnection(id);
			await queryRaw(`UPDATE "Contact" SET "status"='REVOKED',"directInviteById"=NULL WHERE "id"=$1`, [
				id,
			]);
		} else {
			await queryRaw(`UPDATE "Contact" SET "directInviteById"=NULL WHERE "id"=$1`, [id]);
			await refreshContactStatus(id);
		}
		await notify(id, [userId, contact.personId], "CONTACT_REMOVED", contact.status === "PENDING");
		return contact;
	});
}

export async function isAcceptedContact(userId: string, personId: string) {
	const rows = await queryRaw(`SELECT 1 FROM "Contact" WHERE "status"='ACCEPTED' AND ${pairSql} LIMIT 1`, [
		userId,
		personId,
	]);
	return rows.length > 0;
}

/** An accepted contact of the user, with the other person's user id. */
export async function getAcceptedContactForUser(userId: string, contactId: string) {
	const contact = await getContactById(contactId);
	if (contact?.status !== "ACCEPTED" || (contact.requesterId !== userId && contact.recipientId !== userId))
		throw new HttpException("Conhecido não encontrado", 404);
	return {
		...contact,
		otherUserId: contact.requesterId === userId ? contact.recipientId : contact.requesterId,
	};
}
