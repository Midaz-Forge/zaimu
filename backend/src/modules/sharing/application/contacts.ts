import { sendEmail } from "~/modules/auth/email";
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
	createdAt: string;
	email: string;
	hasLinkedDebts: boolean;
	id: string;
	image: string | null;
	name: string;
	personId: string;
	requesterId: string;
	status: "ACCEPTED" | "PENDING";
}

const outbox = new PostgresOutbox();
const pairSql = `(("requesterId"=$1 AND "recipientId"=$2) OR ("requesterId"=$2 AND "recipientId"=$1))`;

export async function listContacts(userId: string): Promise<ContactReturn[]> {
	const rows = await queryRaw<ContactRow>(
		`SELECT contact."id",contact."status",contact."requesterId",person."id" AS "personId",person."name",person."email",person."image",
			EXISTS(SELECT 1 FROM "DebtConnection" debt WHERE debt."status"='ACCEPTED' AND ((debt."requesterId"=contact."requesterId" AND debt."recipientId"=contact."recipientId") OR (debt."requesterId"=contact."recipientId" AND debt."recipientId"=contact."requesterId"))) AS "hasLinkedDebts",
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
		return;
	}
	await queryRaw(
		`INSERT INTO "Contact" ("id","requesterId","recipientId","status","respondedAt") VALUES ($1,$2,$3,'ACCEPTED',now())`,
		[crypto.randomUUID(), requesterId, recipientId],
	);
}

export async function isAcceptedContact(userId: string, personId: string) {
	const rows = await queryRaw(`SELECT 1 FROM "Contact" WHERE "status"='ACCEPTED' AND ${pairSql} LIMIT 1`, [
		userId,
		personId,
	]);
	return rows.length > 0;
}
