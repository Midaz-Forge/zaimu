import { sendEmail } from "~/modules/auth/email";
import { normalizeDebtPersonName } from "~/modules/debts/application/debt-ledger";
import { createEventEnvelope } from "~/shared/application/events";
import { HttpException } from "~/shared/errors";
import { PostgresOutbox } from "~/shared/infra/outbox";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type { ContactReturn } from "../infra/ContactsDTO";
import { lockPair, revokeDataShare } from "./data-shares";

/**
 * An association between two people: a mutual permission to appear in each other's transfers. It exposes no
 * financial data by itself; data shares and shared debts are separate decisions on top of it.
 */
interface ContactRow extends Record<string, unknown> {
	accountName: string;
	createdAt: string;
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

/** Copies the debt nicknames of both sides into the contact, keeping whichever side has one. */
export async function syncContactAliasesFromDebtConnection(connectionId: string) {
	const [connection] = await queryRaw<{ id: string; recipientId: string; requesterId: string }>(
		`SELECT "id","requesterId","recipientId" FROM "DebtConnection" WHERE "id"=$1`,
		[connectionId],
	);
	if (!connection) return;
	const people = await queryRaw<{ name: string; userId: string }>(
		`SELECT "userId","name" FROM "DebtPerson" WHERE "connectionId"=$1 AND "hiddenAt" IS NULL ORDER BY "updatedAt" DESC, "id"`,
		[connectionId],
	);
	const [contact] = await queryRaw<{ id: string; recipientId: string; requesterId: string }>(
		`SELECT "id","requesterId","recipientId" FROM "Contact" WHERE (( "requesterId"=$1 AND "recipientId"=$2) OR ("requesterId"=$2 AND "recipientId"=$1)) LIMIT 1`,
		[connection.requesterId, connection.recipientId],
	);
	if (!contact) return;
	const aliasOf = (userId: string) => people.find(person => person.userId === userId)?.name ?? null;
	await queryRaw(
		`UPDATE "Contact" SET "requesterAlias"=COALESCE($2,"requesterAlias"),"recipientAlias"=COALESCE($3,"recipientAlias"),"updatedAt"=now() WHERE "id"=$1`,
		[contact.id, aliasOf(contact.requesterId), aliasOf(contact.recipientId)],
	);
}

async function syncContactAliasesForPair(first: string, second: string) {
	const [connection] = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "DebtConnection" WHERE "status"='ACCEPTED' AND (("requesterId"=$1 AND "recipientId"=$2) OR ("requesterId"=$2 AND "recipientId"=$1)) ORDER BY "updatedAt" DESC, "id" LIMIT 1`,
		[first, second],
	);
	if (connection) await syncContactAliasesFromDebtConnection(connection.id);
}

const aliasColumnOf = (direction: "RECEIVED" | "SENT") =>
	direction === "SENT" ? "requesterAlias" : "recipientAlias";

/** Sets the nickname the user gives the contact and, when a shared debt links them, the same debt person's name. */
export async function updateContactAlias(userId: string, id: string, name: string | null) {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		const alias = name?.trim().replace(/\s+/g, " ") || null;
		if (alias && alias.length > 100) throw new HttpException("Apelido muito longo", 400);
		await queryRaw(
			`UPDATE "Contact" SET "${aliasColumnOf(contact.direction)}"=$2,"updatedAt"=now() WHERE "id"=$1`,
			[id, alias],
		);
		await syncContactAliasToDebtPerson(userId, contact.personId, alias);
		return findContact(userId, id);
	});
}

async function syncContactAliasToDebtPerson(userId: string, personId: string, alias: string | null) {
	const [person] = await queryRaw<{ id: string }>(
		`SELECT person."id" FROM "DebtPerson" person JOIN "DebtConnection" connection ON connection."id"=person."connectionId"
		WHERE person."userId"=$1 AND person."hiddenAt" IS NULL AND connection."status"='ACCEPTED'
		AND ((connection."requesterId"=$1 AND connection."recipientId"=$2) OR (connection."requesterId"=$2 AND connection."recipientId"=$1))
		ORDER BY person."updatedAt" DESC, person."id" LIMIT 1`,
		[userId, personId],
	);
	if (!person) return;
	const [other] = await queryRaw<{ name: string }>(`SELECT "name" FROM "user" WHERE "id"=$1`, [personId]);
	const debtName = alias ?? other?.name?.trim().replace(/\s+/g, " ") ?? null;
	if (!debtName) return;
	const normalizedName = normalizeDebtPersonName(debtName);
	const conflict = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "DebtPerson" WHERE "userId"=$1 AND "normalizedName"=$2 AND "id"<>$3 LIMIT 1`,
		[userId, normalizedName, person.id],
	);
	if (conflict.length) throw new HttpException("Já existe uma pessoa com este nome nas dívidas", 409);
	await queryRaw(`UPDATE "DebtPerson" SET "name"=$2,"normalizedName"=$3,"updatedAt"=now() WHERE "id"=$1`, [
		person.id,
		debtName,
		normalizedName,
	]);
}

/** The debt person was renamed: the contact side of the same user follows it. */
export async function syncContactAliasFromDebtPerson(connectionId: string) {
	await syncContactAliasesFromDebtConnection(connectionId);
}

export async function listContacts(userId: string): Promise<ContactReturn[]> {
	const rows = await queryRaw<ContactRow>(
		`SELECT contact."id",contact."status",contact."requesterId",person."id" AS "personId",
			person."name" AS "accountName",
			CASE WHEN contact."requesterId"=$1 THEN COALESCE(contact."requesterAlias",person."name") ELSE COALESCE(contact."recipientAlias",person."name") END AS "name",
			person."email",person."image",
			to_char(contact."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
		FROM "Contact" contact
		JOIN "user" person ON person."id"=CASE WHEN contact."requesterId"=$1 THEN contact."recipientId" ELSE contact."requesterId" END
		WHERE contact."requesterId"=$1 OR contact."recipientId"=$1
		ORDER BY contact."createdAt" DESC,contact."id"`,
		[userId],
	);
	return rows.map(({ requesterId, ...row }) => ({
		...row,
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
	await queryRaw(`UPDATE "Contact" SET "status"='ACCEPTED',"respondedAt"=now() WHERE "id"=$1`, [contactId]);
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
		const [existing] = await queryRaw<{ id: string; requesterId: string; status: string }>(
			`SELECT "id","requesterId","status" FROM "Contact" WHERE ${pairSql} LIMIT 1`,
			[userId, recipient.id],
		);
		if (existing?.status === "ACCEPTED")
			throw new HttpException("Esta pessoa já está nos seus conhecidos.", 409);
		if (existing && existing.requesterId === userId)
			throw new HttpException("Você já convidou esta pessoa. Aguarde a resposta.", 409);
		// Both want the association: the pending invitation from the other person is the consent.
		if (existing) return accept(userId, existing.id, recipient.id);
		const id = crypto.randomUUID();
		await queryRaw(`INSERT INTO "Contact" ("id","requesterId","recipientId") VALUES ($1,$2,$3)`, [
			id,
			userId,
			recipient.id,
		]);
		await notify(id, [userId, recipient.id], "CONTACT_PENDING");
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
		return findContact(userId, id);
	});
}

export async function respondContact(userId: string, id: string, action: "ACCEPTED" | "DECLINED") {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		if (contact.direction !== "RECEIVED") throw new HttpException("Conhecido não encontrado", 404);
		if (contact.status === "ACCEPTED") {
			if (action === "ACCEPTED") return contact;
			throw new HttpException("Este convite já foi respondido.", 409);
		}
		if (action === "ACCEPTED") return accept(userId, id, contact.personId);
		await clearInvitationNotice(userId, id);
		await queryRaw(`DELETE FROM "Contact" WHERE "id"=$1`, [id]);
		await notify(id, [userId, contact.personId], "CONTACT_DECLINED");
		return contact;
	});
}

/** Either person ends the association (or the sender cancels the invitation); shares between them end with it. */
export async function removeContact(userId: string, id: string) {
	return withRawTransaction(async () => {
		const initial = await findContact(userId, id);
		await lockPair(userId, initial.personId);
		const contact = await findContact(userId, id);
		const shares = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "DataShare" WHERE "status" IN ('PENDING','ACCEPTED') AND (("ownerId"=$1 AND "recipientId"=$2) OR ("ownerId"=$2 AND "recipientId"=$1))`,
			[userId, contact.personId],
		);
		if (contact.status === "ACCEPTED")
			for (const share of shares) await revokeDataShare(userId, share.id);
		await clearInvitationNotice(contact.personId, id);
		await queryRaw(`DELETE FROM "Contact" WHERE "id"=$1`, [id]);
		await notify(id, [userId, contact.personId], "CONTACT_REMOVED", contact.status === "PENDING");
		return contact;
	});
}

/** Accepting a shared debt or a data share is also accepting the person. */
export async function ensureAcceptedContact(requesterId: string, recipientId: string) {
	await lockPair(requesterId, recipientId);
	const updated = await queryRaw<{ id: string }>(
		`UPDATE "Contact" SET "status"='ACCEPTED',"respondedAt"=COALESCE("respondedAt",now()) WHERE ${pairSql} RETURNING "id"`,
		[requesterId, recipientId],
	);
	if (updated.length) {
		await clearInvitationNotice(recipientId, updated[0]!.id);
		await clearInvitationNotice(requesterId, updated[0]!.id);
	} else
		await queryRaw(
			`INSERT INTO "Contact" ("id","requesterId","recipientId","status","respondedAt") VALUES ($1,$2,$3,'ACCEPTED',now())`,
			[crypto.randomUUID(), requesterId, recipientId],
		);
	await syncContactAliasesForPair(requesterId, recipientId);
}

export async function isAcceptedContact(userId: string, personId: string) {
	const rows = await queryRaw(`SELECT 1 FROM "Contact" WHERE "status"='ACCEPTED' AND ${pairSql} LIMIT 1`, [
		userId,
		personId,
	]);
	return rows.length > 0;
}
