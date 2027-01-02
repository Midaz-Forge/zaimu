import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { matchContactTransfers } from "../application/match-contact-transfers";

const url = requireFixtureUrl("DATABASE_URL");
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const people = ["ctm-ana", "ctm-bia", "ctm-caio"] as const;
type Person = (typeof people)[number];
const [ana, bia, caio] = people;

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
	await queryRaw(
		`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Real',2) ON CONFLICT DO NOTHING`,
	);
	for (const id of people) {
		await queryRaw(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
			[id, `${id}@example.test`],
		);
		await queryRaw(`INSERT INTO "BankSyncConfig" ("userId") VALUES ($1)`, [id]);
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ($1,$2,'Conta','CHECKING')`,
			[`${id}-account`, id],
		);
		await queryRaw(
			`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ($1,'BRL',0)`,
			[`${id}-account`],
		);
		await queryRaw(
			`INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts","holderTaxIdHash") VALUES ($1,$2,'POLP',$4,'Banco','AUTHORISED','[]',$3)`,
			[`${id}-conn`, id, `hash-${id}`, `${id}-conn`],
		);
		await queryRaw(
			`INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ($1,$2,$3,$4)`,
			[`${id}-bind`, `${id}-conn`, `${id}-remote`, `${id}-account`],
		);
	}
	await queryRaw(
		`INSERT INTO "Contact" ("id","requesterId","recipientId","status") VALUES ('ctm-ab',$1,$2,'ACCEPTED'),('ctm-ac',$1,$3,'PENDING')`,
		[ana, bia, caio],
	);
});
afterAll(() => closeDatabase());

/** A bank movement of `owner` already in their book; `party` is who their bank names at the other side. */
async function movement(
	id: string,
	owner: Person,
	party: Person | null,
	amount: number,
	time: string | null,
	date = "2026-03-01",
	state = "APPLIED",
) {
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","date","time","description","storeName","originFinancialAccountId","destinationFinancialAccountId")
		VALUES ($1,$2,$3::text::"TransactionType",$4,$4,$5::date,$6::time,'Pix',$7,$8,$9)`,
		[
			id,
			owner,
			amount < 0 ? "EXPENSE" : "INCOME",
			Math.abs(amount),
			date,
			time,
			amount < 0 ? "Loja" : null,
			amount < 0 ? `${owner}-account` : null,
			amount < 0 ? null : `${owner}-account`,
		],
	);
	await queryRaw(
		`INSERT INTO "BankSyncRecord" ("id","userId","remoteAccountId","identity","snapshot","state","localKind","localId","counterpartyTaxIdHash")
		VALUES ($1,$2,$3,$7,$4::jsonb,$5,'TRANSACTION',$1,$6)`,
		[
			id,
			owner,
			`${owner}-remote`,
			JSON.stringify({ amount, currency: "BRL", date, operation: "TRANSACTION", time }),
			state,
			party && `hash-${party}`,
			id,
		],
	);
}
const match = (userId: string) => matchContactTransfers(userId, async id => [id], []);
const row = async (id: string) =>
	(
		await queryRaw<Record<string, unknown>>(
			`SELECT "type"::text AS "type","counterpartTransactionId","counterpartUserId","counterpartFinancialAccountId","linkedByUserId","storeName","description","originFinancialAccountId","destinationFinancialAccountId" FROM "Transaction" WHERE "id"=$1`,
			[id],
		)
	)[0]!;

describe("transfers between contacts recognized by the bank sync", () => {
	test("both sides become one transfer without telling either account", async () => {
		await movement("ctm-out", ana, bia, -50, "23:59:40", "2026-03-01");
		await movement("ctm-in", bia, ana, 50, "00:00:10", "2026-03-02");
		expect((await match(bia)).sort()).toEqual([ana, bia]);
		expect(await row("ctm-out")).toEqual({
			counterpartFinancialAccountId: null,
			counterpartTransactionId: "ctm-in",
			counterpartUserId: bia,
			description: "Pix",
			destinationFinancialAccountId: null,
			linkedByUserId: bia,
			originFinancialAccountId: `${ana}-account`,
			storeName: null,
			type: "TRANSFER",
		});
		expect(await row("ctm-in")).toMatchObject({
			counterpartTransactionId: "ctm-out",
			counterpartUserId: ana,
			destinationFinancialAccountId: `${bia}-account`,
			originFinancialAccountId: null,
			type: "TRANSFER",
		});
	});

	test("an undone transfer is not joined again", async () => {
		await queryRaw(
			`UPDATE "Transaction" SET "type"=CASE WHEN "id"='ctm-out' THEN 'EXPENSE' ELSE 'INCOME' END::"TransactionType","counterpartTransactionId"=NULL,"counterpartUserId"=NULL,"linkedByUserId"=NULL WHERE "id" IN ('ctm-out','ctm-in')`,
		);
		expect(await match(ana)).toEqual([]);
		expect((await row("ctm-out")).type).toBe("EXPENSE");
	});

	test("people who are not contacts are left alone", async () => {
		await movement("ctm-out-c", ana, caio, -60, "10:00:00");
		await movement("ctm-in-c", caio, ana, 60, "10:00:00");
		expect(await match(ana)).toEqual([]);
	});

	test("both banks have to name the other person", async () => {
		await movement("ctm-out-d", ana, bia, -70, "10:00:00");
		await movement("ctm-in-d", bia, caio, 70, "10:00:00");
		await movement("ctm-out-e", ana, null, -71, "10:00:00");
		await movement("ctm-in-e", bia, ana, 71, "10:00:00");
		expect(await match(ana)).toEqual([]);
	});

	test("more than a minute apart is another movement", async () => {
		await movement("ctm-out-f", ana, bia, -80, "10:00:00");
		await movement("ctm-in-f", bia, ana, 80, "10:01:01");
		expect(await match(ana)).toEqual([]);
	});

	test("a twin still in review keeps the pair ambiguous", async () => {
		await movement("ctm-out-g", ana, bia, -90, "10:00:00");
		await movement("ctm-in-g", bia, ana, 90, "10:00:00");
		await movement("ctm-in-g2", bia, ana, 90, "10:00:20", "2026-03-01", "REVIEW");
		expect(await match(ana)).toEqual([]);
	});

	test("an entry a debt depends on keeps its type", async () => {
		await movement("ctm-out-h", ana, bia, -95, "10:00:00");
		await movement("ctm-in-h", bia, ana, 95, "10:00:00");
		await queryRaw(
			`INSERT INTO "DebtSplit" ("id","userId","transactionId","mode") VALUES ('ctm-split',$1,'ctm-out-h','FIXED')`,
			[ana],
		);
		expect(await match(ana)).toEqual([]);
	});
});
