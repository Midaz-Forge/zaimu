import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const currentUser = "owner";
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => currentUser }));
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));

const { TransactionsController } = await import("../infra/elysia/TransactionsController");
const { applyAccountRestriction } = await import("~/modules/stores/application/restricted-store");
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
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" (id,email,name,role) VALUES ('owner','restricted-owner@test.invalid','Owner','USER')`,
	);
	await queryRaw(
		`INSERT INTO "Store" ("id","name","normalizedName") VALUES ('amazon','Amazon','amazon'),('bakery','Padaria','padaria')`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" (id,"userId",name,type,"restrictedStoreId") VALUES
		 ('restricted','owner','Cashback Amazon','REWARDS','amazon'),('bank','owner','Banco','CHECKING',NULL),('wallet','owner','Carteira','CASH',NULL)`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode",balance) VALUES ('restricted','BRL',100),('bank','BRL',100),('wallet','BRL',100)`,
	);
	await queryRaw(
		`INSERT INTO "RewardsAccount" (id,"financialAccountId",kind,"initialBalance","assetCode") VALUES ('restricted-rewards','restricted','CASHBACK',100,'BRL')`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" (id,"userId",name,type) VALUES ('card-account','owner','Cartão','CREDIT_CARD'),('other-card-account','owner','Outro cartão','CREDIT_CARD')`,
	);
	await queryRaw(
		`INSERT INTO "CreditCard" (id,"financialAccountId","creditLimit","statementDay","dueDay","restrictedStoreId") VALUES ('card-amazon','card-account',1000,10,20,'amazon'),('card-other','other-card-account',1000,10,20,NULL)`,
	);
}, 60_000);
afterAll(() => closeDatabase());

test("an expense on a restricted account uses its store when none is given", async () => {
	const { json, status } = await call("POST", "/transactions", {
		amount: "10",
		currency: "BRL",
		date: "2026-03-10",
		description: "Compra Amazon",
		originFinancialAccountId: "restricted",
		type: "EXPENSE",
	});
	expect(status).toBe(200);
	expect(json.storeName).toBe("Amazon");
});

test("an expense at another store, a transfer and a payment to another card are refused", async () => {
	const other = await call("POST", "/transactions", {
		amount: "10",
		currency: "BRL",
		date: "2026-03-10",
		originFinancialAccountId: "restricted",
		storeName: "Padaria",
		type: "EXPENSE",
	});
	expect(other.status).toBe(400);
	expect(other.json).toEqual({ error: "Esta conta só aceita gastos em Amazon" });

	const transfer = await call("POST", "/transactions", {
		amount: "10",
		currency: "BRL",
		date: "2026-03-10",
		destinationFinancialAccountId: "bank",
		originFinancialAccountId: "restricted",
		type: "TRANSFER",
	});
	expect(transfer.status).toBe(400);
	expect(transfer.json).toEqual({ error: "Esta conta só aceita gastos em Amazon" });
});

test("income into a restricted account stays allowed", async () => {
	const { status } = await call("POST", "/transactions", {
		amount: "5",
		currency: "BRL",
		date: "2026-03-11",
		destinationFinancialAccountId: "restricted",
		originFinancialAccountId: "bank",
		type: "INCOME",
	});
	expect(status).toBe(200);
});

test("editing a transaction to spend elsewhere or moving it to the restricted account is refused", async () => {
	const created = await call("POST", "/transactions", {
		amount: "10",
		currency: "BRL",
		date: "2026-03-10",
		originFinancialAccountId: "restricted",
		type: "EXPENSE",
	});
	expect(created.status).toBe(200);
	const id = String(created.json.id);
	expect((await call("PATCH", `/transactions/${id}`, { storeName: "Padaria" })).status).toBe(400);

	const outside = await call("POST", "/transactions", {
		amount: "10",
		currency: "BRL",
		date: "2026-03-10",
		originFinancialAccountId: "wallet",
		storeName: "Padaria",
		type: "EXPENSE",
	});
	expect(outside.status).toBe(200);
	const moved = await call("PATCH", `/transactions/${String(outside.json.id)}`, {
		originFinancialAccountId: "restricted",
	});
	expect(moved.status).toBe(400);
});

test("an invoice payment from a restricted account only accepts a card restricted to the same store", async () => {
	await expect(
		applyAccountRestriction("restricted", { paymentCreditCardId: "card-other", type: "EXPENSE" }),
	).rejects.toThrow("só aceita gastos em Amazon");
	await expect(
		applyAccountRestriction("restricted", { paymentCreditCardId: "card-amazon", type: "EXPENSE" }),
	).resolves.toBeNull();
	await expect(
		applyAccountRestriction("bank", { paymentCreditCardId: "card-other", type: "EXPENSE" }),
	).resolves.toBeNull();
});
