import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { resolveDebtPersonNames } from "~/modules/debts/application/debt-person-name";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import {
	ensureAcceptedContact,
	inviteContact,
	isAcceptedContact,
	listContacts,
	removeContact,
	respondContact,
	updateContactAlias,
} from "../application/contacts";
import { createDataShare, listDataShares, respondDataShare } from "../application/data-shares";

const url = requireFixtureUrl("DATABASE_URL");
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const me = "ctc-me",
	friend = "ctc-friend",
	stranger = "ctc-stranger";

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(
		client,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
		await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
	await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
	await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
	await client.end();
	for (const id of [me, friend, stranger])
		await queryRaw(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
			[id, `${id}@example.test`],
		);
});
afterAll(() => closeDatabase());

const notices = async (userId: string) =>
	(
		await queryRaw<{ event: string }>(
			`SELECT "payload"->>'event' AS "event" FROM "AppNotification" WHERE "userId"=$1 ORDER BY "createdAt"`,
			[userId],
		)
	).map(row => row.event);

describe("associated people", () => {
	test("only an accepted invitation associates two people, and it shares no data", async () => {
		await expect(inviteContact(me, `${me}@example.test`)).rejects.toThrow("Escolha outra conta");
		await expect(inviteContact(me, "nobody@example.test")).rejects.toThrow("e-mail verificado");
		const invitation = await inviteContact(me, `${friend}@example.test`);
		expect(invitation).toMatchObject({ direction: "SENT", personId: friend, status: "PENDING" });
		expect(await isAcceptedContact(me, friend)).toBe(false);
		expect(await notices(friend)).toEqual(["CONTACT_PENDING"]);
		await expect(inviteContact(me, `${friend}@example.test`)).rejects.toThrow("já convidou");
		await expect(respondContact(me, invitation.id, "ACCEPTED")).rejects.toThrow("não encontrado");
		await expect(respondContact(stranger, invitation.id, "ACCEPTED")).rejects.toThrow("não encontrado");
		await respondContact(friend, invitation.id, "ACCEPTED");
		expect(await isAcceptedContact(friend, me)).toBe(true);
		expect(await notices(friend)).toEqual([]);
		expect(await notices(me)).toEqual(["CONTACT_ACCEPTED"]);
		expect(await listDataShares(me)).toEqual([]);
	});

	test("inviting whoever already invited you accepts their invitation", async () => {
		await inviteContact(stranger, `${me}@example.test`);
		expect(await inviteContact(me, `${stranger}@example.test`)).toMatchObject({ status: "ACCEPTED" });
		expect((await listContacts(stranger)).map(contact => contact.personId)).toEqual([me]);
	});

	test("ending the association also ends the data shares between both", async () => {
		const share = await createDataShare(me, {
			recipientEmail: `${friend}@example.test`,
			rules: [{ permission: "VIEW", scope: "ALL" }],
		});
		await respondDataShare(friend, share.id, "ACCEPTED");
		const contact = (await listContacts(friend)).find(row => row.personId === me)!;
		await removeContact(friend, contact.id);
		expect(await isAcceptedContact(me, friend)).toBe(false);
		expect(await listDataShares(me)).toEqual([]);
	});

	test("accepting a data share associates both people", async () => {
		const share = await createDataShare(friend, {
			recipientEmail: `${stranger}@example.test`,
			rules: [{ permission: "VIEW", scope: "ALL" }],
		});
		expect(await isAcceptedContact(friend, stranger)).toBe(false);
		await respondDataShare(stranger, share.id, "ACCEPTED");
		expect(await isAcceptedContact(friend, stranger)).toBe(true);
	});

	test("a linked debt person shows the contact nickname from each side", async () => {
		await ensureAcceptedContact(friend, me);
		const { id: contactId } = (await listContacts(me)).find(row => row.personId === friend)!;
		await queryRaw(
			`INSERT INTO "DebtConnection" ("id","requesterId","recipientId","contactId","status") VALUES ('ctc-debt',$1,$2,$3,'ACCEPTED')`,
			[friend, me, contactId],
		);
		await queryRaw(
			`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName","contactId") VALUES
			 ('ctc-p-friend',$1,'Local do amigo','local do amigo',$3),
			 ('ctc-p-me',$2,'Local para mim','local para mim',$3)`,
			[friend, me, contactId],
		);
		await updateContactAlias(me, contactId, "  Apelido para o amigo  ");
		await updateContactAlias(friend, contactId, "Apelido para mim");
		expect((await listContacts(me)).find(row => row.personId === friend)?.name).toBe(
			"Apelido para o amigo",
		);
		expect((await listContacts(friend)).find(row => row.personId === me)?.name).toBe("Apelido para mim");
		const names = await resolveDebtPersonNames(["ctc-p-me", "ctc-p-friend"]);
		expect(names.get("ctc-p-me")).toBe("Apelido para o amigo");
		expect(names.get("ctc-p-friend")).toBe("Apelido para mim");
		const [stored] = await queryRaw<{ name: string }>(
			`SELECT "name" FROM "DebtPerson" WHERE "id"='ctc-p-me'`,
		);
		expect(stored.name).toBe("Local para mim");
	});

	test("the contact alias falls back to the account name and follows edits", async () => {
		const contact = (await listContacts(me)).find(row => row.personId === friend)!;
		await updateContactAlias(me, contact.id, null);
		expect((await listContacts(me)).find(row => row.personId === friend)?.name).toBe(friend);
		const names = await resolveDebtPersonNames(["ctc-p-me"]);
		expect(names.get("ctc-p-me")).toBe(friend);
	});

	test("removing the contact revokes active shares and ends the shared debt connection", async () => {
		const contact = (await listContacts(me)).find(row => row.personId === friend)!;
		const share = await createDataShare(me, {
			recipientEmail: `${friend}@example.test`,
			rules: [{ permission: "VIEW", scope: "ALL" }],
		});
		await respondDataShare(friend, share.id, "ACCEPTED");
		await queryRaw(
			`INSERT INTO "DebtEvent" ("id","debtPersonId","connectionId","createdByUserId","kind","amount","effect")
			 VALUES ('ctc-event','ctc-p-me','ctc-debt',$1,'ORIGIN',10,10)`,
			[me],
		);
		await removeContact(friend, contact.id);
		expect(await isAcceptedContact(me, friend)).toBe(false);
		expect((await listContacts(me)).some(row => row.personId === friend)).toBe(false);
		expect(await listDataShares(me)).toEqual([]);
		const [connection] = await queryRaw<{ status: string }>(
			`SELECT "status" FROM "DebtConnection" WHERE "id"='ctc-debt'`,
		);
		expect(connection.status).toBe("ENDED");
		const events = await queryRaw(`SELECT 1 FROM "DebtEvent" WHERE "id"='ctc-event'`);
		expect(events).toHaveLength(1);
		const [contactRow] = await queryRaw<{ status: string }>(
			`SELECT "status" FROM "Contact" WHERE "id"=$1`,
			[contact.id],
		);
		expect(contactRow.status).toBe("REVOKED");
	});
});
