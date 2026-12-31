import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import {
	assignAwaitingTransfer,
	claimAwaitingTransfer,
	createAwaitingRow,
	listAwaitingTransfers,
	mergeAwaitingTransfer,
} from "../application/contact-transfers";
import { editableCounterpart, mirrorTransferEdit } from "../application/cross-owner-transfer";

const url = requireFixtureUrl("DATABASE_URL");
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const me = "ctt-me",
	friend = "ctt-friend",
	stranger = "ctt-stranger";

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
	await queryRaw(
		`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Real',2) ON CONFLICT DO NOTHING`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('ctt-mine',$1,'Minha','CHECKING'),('ctt-theirs',$2,'Dela','CHECKING'),('ctt-other',$3,'Alheia','CHECKING')`,
		[me, friend, stranger],
	);
	await queryRaw(
		`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('ctt-mine','BRL',0),('ctt-theirs','BRL',0),('ctt-other','BRL',0)`,
	);
	await queryRaw(
		`INSERT INTO "Contact" ("id","requesterId","recipientId","status") VALUES ('ctt-contact',$1,$2,'ACCEPTED')`,
		[me, friend],
	);
});
afterAll(() => closeDatabase());

/** Runs `run` the way a request of `actor` does, so the ownership trigger decides every write. */
const as = <T>(actor: string, run: () => Promise<T>) =>
	withRawTransaction(async () => {
		await queryRaw(`SELECT set_config('zaimu.request_user',$1,true)`, [actor]);
		return run();
	});

/** A transfer of 100 (plus 2 of fees) sent by `me` to `personId`. */
const send = (id: string, date: string, personId = friend) =>
	as(me, async () => {
		const awaitingId = crypto.randomUUID();
		const row = {
			amount: "102",
			bookingCurrency: "BRL",
			currency: "BRL",
			date,
			id,
			originalAmount: "100",
			userId: me,
		};
		await queryRaw(
			`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","date","originFinancialAccountId","counterpartTransactionId","counterpartUserId","linkedByUserId") VALUES ($1,$2,'TRANSFER',102,100,$3,'ctt-mine',$4,$5,$2)`,
			[id, me, date, awaitingId, personId],
		);
		return createAwaitingRow(row, personId, "ORIGIN", awaitingId);
	});
const row = async (id: string) =>
	(
		await queryRaw<Record<string, unknown>>(
			`SELECT "amount"::float8 AS "amount","date"::text AS "date","type"::text AS "type","awaitingAccountSide","counterpartTransactionId","originFinancialAccountId","destinationFinancialAccountId","counterpartFinancialAccountId" FROM "Transaction" WHERE "id"=$1`,
			[id],
		)
	)[0];

describe("transfers with an associated person", () => {
	test("the other person gets a row without account, for the principal only", async () => {
		const id = await send("ctt-1", "2026-03-01");
		expect(await row(id)).toMatchObject({
			amount: 100,
			awaitingAccountSide: "DESTINATION",
			counterpartFinancialAccountId: null,
			counterpartTransactionId: "ctt-1",
			destinationFinancialAccountId: null,
			originFinancialAccountId: null,
		});
		expect(await listAwaitingTransfers(friend)).toMatchObject([
			{ amount: "100", candidates: [], id, personName: me, side: "DESTINATION" },
		]);
		expect(await listAwaitingTransfers(me)).toEqual([]);
	});

	test("the database refuses the same write for someone who is not associated", async () => {
		await expect(send("ctt-refused", "2026-03-02", stranger)).rejects.toThrow(
			"Financial ownership changed",
		);
	});

	test("edits follow whoever registered it only until the account is chosen", async () => {
		const id = await send("ctt-2", "2026-03-03");
		const edit = (amount: string) =>
			as(me, () =>
				mirrorTransferEdit(me, {
					amount,
					bookingCurrency: "BRL",
					counterpartTransactionId: id,
					currency: "BRL",
					date: "2026-03-04",
					originalAmount: amount,
					originFinancialAccountId: "ctt-mine",
				}),
			);
		await edit("80");
		expect(await row(id)).toMatchObject({ amount: 80, date: "2026-03-04" });
		await expect(as(friend, () => assignAwaitingTransfer(friend, id, "ctt-mine"))).rejects.toThrow(
			"Conta financeira não encontrada",
		);
		await expect(as(me, () => assignAwaitingTransfer(me, id, "ctt-mine"))).rejects.toThrow("não aguarda");
		await as(friend, () => assignAwaitingTransfer(friend, id, "ctt-theirs"));
		expect(await row(id)).toMatchObject({
			awaitingAccountSide: null,
			destinationFinancialAccountId: "ctt-theirs",
		});
		expect(await editableCounterpart(me, id)).toBeNull();
		await edit("10");
		expect(await row(id)).toMatchObject({ amount: 80 });
	});

	test("an entry already recorded is absorbed and keeps its bank identity", async () => {
		const id = await send("ctt-3", "2026-03-10");
		await queryRaw(
			`INSERT INTO "Transaction" ("id","userId","type","amount","date","description","destinationFinancialAccountId") VALUES ('ctt-synced',$1,'INCOME',100,'2026-03-11','PIX recebido','ctt-theirs'),('ctt-far',$1,'INCOME',100,'2026-03-20','Outro','ctt-theirs'),('ctt-out',$1,'EXPENSE',100,'2026-03-10','Saída',NULL)`,
			[friend],
		);
		await queryRaw(
			`INSERT INTO "TransactionExternalReference" ("id","transactionId","financialAccountId","externalId") VALUES ('ctt-ref','ctt-synced','ctt-theirs','bank-1')`,
		);
		const pending = (await listAwaitingTransfers(friend)).find(item => item.id === id)!;
		expect(pending.candidates.map(candidate => candidate.id)).toEqual(["ctt-synced"]);
		await expect(as(friend, () => mergeAwaitingTransfer(friend, id, "ctt-far"))).rejects.toThrow(
			"não corresponde",
		);
		await as(friend, () => mergeAwaitingTransfer(friend, id, "ctt-synced"));
		expect(await row("ctt-synced")).toBeUndefined();
		expect(await row(id)).toMatchObject({
			awaitingAccountSide: null,
			counterpartTransactionId: "ctt-3",
			date: "2026-03-11",
			destinationFinancialAccountId: "ctt-theirs",
			type: "TRANSFER",
		});
		const [reference] = await queryRaw<{ transactionId: string }>(
			`SELECT "transactionId" FROM "TransactionExternalReference" WHERE "id"='ctt-ref'`,
		);
		expect(reference?.transactionId).toBe(id);
	});

	test("a synced movement claims the only transfer of its day, value and direction", async () => {
		const id = await send("ctt-4", "2026-03-15");
		const claim = (amount: number, date = "2026-03-15") =>
			claimAwaitingTransfer(friend, "ctt-theirs", { amount, currency: "BRL", date });
		expect(await claim(-100)).toBeNull();
		expect(await claim(99)).toBeNull();
		expect(await claim(100, "2026-03-16")).toBeNull();
		const twin = await send("ctt-5", "2026-03-15");
		expect(await claim(100)).toBeNull();
		await as(me, () => queryRaw(`DELETE FROM "Transaction" WHERE "id"=$1`, [twin]));
		expect(await claim(100)).toBe(id);
		expect(await row(id)).toMatchObject({ destinationFinancialAccountId: "ctt-theirs" });
	});

	test("after the association ends nothing else is written on the other side", async () => {
		const id = await send("ctt-6", "2026-03-18");
		await queryRaw(`DELETE FROM "Contact" WHERE "id"='ctt-contact'`);
		expect(await editableCounterpart(me, id)).toBeNull();
		await expect(as(me, () => queryRaw(`DELETE FROM "Transaction" WHERE "id"=$1`, [id]))).rejects.toThrow(
			"Financial ownership changed",
		);
	});
});
