import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
let currentUser = "me";
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => currentUser }));
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));

const { TransactionsController } = await import("../infra/elysia/TransactionsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(TransactionsController);
const call = async (method: string, path: string, body?: unknown) => {
	const response = await app.handle(
		new Request(`http://localhost${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
	return { json: (await response.json()) as Record<string, unknown>, status: response.status };
};
const debtOf = (debtPersonId: string) => ({
	mode: "SHARES",
	ownerShares: null,
	participants: [{ debtPersonId, shares: 1 }],
});
const effects = async (transactionId: string) =>
	(
		await queryRaw<{ effect: number }>(
			`SELECT event."effect"::float8 AS "effect" FROM "DebtEvent" event JOIN "DebtTransactionLink" link ON link."eventId"=event."id" WHERE link."transactionId"=$1 AND event."deletedAt" IS NULL`,
			[transactionId],
		)
	).map(event => event.effect);
const income = async () => {
	const { json, status } = await call("POST", "/transactions", {
		amount: "100",
		currency: "BRL",
		date: "2026-03-10",
		debtSplit: debtOf("friend-person"),
		destinationFinancialAccountId: "mine",
		type: "INCOME",
	});
	if (status !== 200) throw new Error(`Income not created: ${status}`);
	return String(json.id);
};
const receive = (id: string, body: object = {}) =>
	call("PATCH", `/transactions/${id}`, {
		contactUserId: "friend",
		destinationFinancialAccountId: "mine",
		originFinancialAccountId: null,
		type: "TRANSFER",
		...body,
	});

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
			await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
		for (const script of [
			"../../../../../packages/sql/scripts/account-transfer-guards.sql",
			"../../../../../packages/sql/scripts/data-sharing.sql",
		])
			await client.query(await Bun.file(new URL(script, import.meta.url)).text());
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Real',2) ON CONFLICT DO NOTHING`,
		);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" (id,email,name,role) VALUES ('me','ctd-me@test.invalid','Me','USER'),('friend','ctd-friend@test.invalid','Friend','USER')`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" (id,"userId",name,type) VALUES ('mine','me','Minha','CHECKING'),('theirs','friend','Dela','CHECKING')`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode",balance) VALUES ('mine','BRL',0),('theirs','BRL',0)`,
	);
	await queryRaw(
		`INSERT INTO "Contact" ("id","requesterId","recipientId","status") VALUES ('contact','me','friend','ACCEPTED')`,
	);
	await queryRaw(
		`INSERT INTO "DebtConnection" ("id","requesterId","recipientId","contactId","status") VALUES ('connection','me','friend','contact','ACCEPTED')`,
	);
	await queryRaw(
		`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName","contactId") VALUES ('friend-person','me','Friend','friend','contact'),('me-person','friend','Me','me','contact')`,
	);
}, 60_000);
beforeEach(() => {
	currentUser = "me";
});
afterAll(() => closeDatabase());

test("an income with a debt keeps it when it becomes a transfer received from someone", async () => {
	const id = await income();
	expect(await effects(id)).toEqual([-100]);
	const saved = await receive(id, { debtSplit: debtOf("friend-person") });
	expect(saved.status).toBe(200);
	expect(saved.json.debtSplit).toMatchObject({ participants: [{ debtPersonId: "friend-person" }] });
	expect(saved.json.linkedDebt ?? null).toBeNull();
	expect(await effects(id)).toEqual([-100]);
	// Clients that say nothing about the debt keep it, and its value follows the transfer.
	expect((await call("PATCH", `/transactions/${id}`, { amount: "80" })).status).toBe(200);
	expect(await effects(id)).toEqual([-80]);
	expect((await call("PATCH", `/transactions/${id}`, { debtSplit: null })).status).toBe(200);
	expect(await effects(id)).toEqual([]);
});

test("a new transfer received from someone may carry a debt", async () => {
	const { json, status } = await call("POST", "/transactions", {
		amount: "50",
		contactUserId: "friend",
		currency: "BRL",
		date: "2026-03-12",
		debtSplit: debtOf("friend-person"),
		destinationFinancialAccountId: "mine",
		type: "TRANSFER",
	});
	expect(status).toBe(200);
	expect(await effects(String(json.id))).toEqual([-50]);
});

test("connected people register the debt of a transfer only once", async () => {
	const id = await income();
	const saved = await receive(id, { debtSplit: debtOf("friend-person") });
	expect(saved.status).toBe(200);
	const theirs = String(saved.json.counterpartTransactionId);
	currentUser = "friend";
	const body = { originFinancialAccountId: "theirs" };
	const repeated = await call("PATCH", `/transactions/${theirs}`, {
		...body,
		debtSplit: debtOf("me-person"),
	});
	expect(repeated.status).toBe(409);
	expect(await effects(theirs)).toEqual([]);
	expect((await call("PATCH", `/transactions/${theirs}`, body)).status).toBe(200);
	expect(await effects(id)).toEqual([-100]);
});
