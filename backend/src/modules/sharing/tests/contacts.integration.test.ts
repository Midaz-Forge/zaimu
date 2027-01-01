import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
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
	syncContactAliasFromDebtPerson,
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

	test("a debt accepted by both people makes them contacts and syncs each side's nickname", async () => {
		await queryRaw(
			`INSERT INTO "DebtConnection" ("id","requesterId","recipientId","status") VALUES ('ctc-debt',$1,$2,'ACCEPTED')`,
			[friend, me],
		);
		await queryRaw(
			`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName","connectionId") VALUES
			 ('ctc-p-friend',$1,'Apelido para o amigo','apelido para o amigo','ctc-debt'),
			 ('ctc-p-me',$2,'Apelido para mim','apelido para mim','ctc-debt')`,
			[friend, me],
		);
		await ensureAcceptedContact(friend, me);
		const mine = (await listContacts(me)).find(contact => contact.personId === friend)!;
		const theirs = (await listContacts(friend)).find(contact => contact.personId === me)!;
		expect(mine.name).toBe("Apelido para mim");
		expect(theirs.name).toBe("Apelido para o amigo");
		expect(mine.accountName).toBe(me);
		expect(theirs.accountName).toBe(friend);
	});

	test("renaming the debt person or the contact keeps both in sync", async () => {
		await queryRaw(
			`UPDATE "DebtPerson" SET "name"='Novo apelido',"normalizedName"='novo apelido' WHERE "id"='ctc-p-me'`,
		);
		await syncContactAliasFromDebtPerson("ctc-debt");
		const contact = (await listContacts(me)).find(row => row.personId === friend)!;
		expect(contact.name).toBe("Novo apelido");
		expect((await updateContactAlias(me, contact.id, "  Meu   apelido  ")).name).toBe("Meu apelido");
		const [person] = await queryRaw<{ name: string; normalizedName: string }>(
			`SELECT "name","normalizedName" FROM "DebtPerson" WHERE "id"='ctc-p-me'`,
		);
		expect(person).toEqual({ name: "Meu apelido", normalizedName: "meu apelido" });
		await queryRaw(
			`UPDATE "DebtPerson" SET "name"='Nome do amigo',"normalizedName"='nome do amigo' WHERE "id"='ctc-p-me'`,
		);
		await updateContactAlias(me, contact.id, null);
		expect((await listContacts(me)).find(row => row.personId === friend)?.name).toBe(friend);
		expect((await listContacts(friend)).find(row => row.personId === me)?.name).toBe(
			"Apelido para o amigo",
		);
	});
});
