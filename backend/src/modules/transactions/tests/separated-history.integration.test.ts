import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "sep-owner" }));
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));

const { TransactionsController } = await import("../infra/elysia/TransactionsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { withTransaction } = await import("~/shared/infra/sql");
const { persistReconciledImportItem } =
	await import("~/modules/transaction-imports/application/import-service");
const app = new Elysia().use(GlobalPlugin).use(TransactionsController);

const send = (method: string, path: string, body?: Record<string, unknown>) =>
	app.handle(
		new Request(`http://localhost/transactions/${path}`, {
			body: body && JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
const stored = async (id: string) =>
	(await queryRaw<Record<string, unknown>>(`SELECT * FROM "Transaction" WHERE "id"=$1`, [id]))[0];
const isProtected = async (id: string) =>
	(await queryRaw(`SELECT 1 FROM "DetachedFinancialRecord" WHERE "entityId"=$1`, [id])).length === 1;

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
		`INSERT INTO "user" (id,email,name,role) VALUES ('sep-owner','sep-owner@test.invalid','Owner','USER'),('sep-other','sep-other@test.invalid','Other','USER')`,
	);
	await queryRaw(
		`WITH accounts AS (INSERT INTO "FinancialAccount" (id,"userId",name,type) VALUES ('sep-savings','sep-owner','Faturas','SAVINGS'),('sep-bank','sep-owner','Bank','CHECKING'),('sep-foreign','sep-other','Foreign','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('sep-savings','BRL',0),('sep-bank','BRL',0),('sep-foreign','BRL',0)`,
	);
	await queryRaw(
		`INSERT INTO "DataShare" ("id","ownerId","recipientId","status") VALUES ('sep-share','sep-other','sep-owner','ACCEPTED')`,
	);
	await queryRaw(
		`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","entityType","entityId") VALUES ('sep-rule','sep-share','ENTITY','EDIT','FINANCIAL_ACCOUNT','sep-foreign')`,
	);
}, 60_000);
beforeEach(async () => {
	await queryRaw(`DELETE FROM "DetachedFinancialRecord"`);
	await queryRaw(`DELETE FROM "Transaction"`);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","originalAmount","bookingCurrency","currency","date","time","type","originFinancialAccountId") VALUES ('sep-payment','sep-owner',2966.99,2966.99,'BRL','BRL','2026-08-19','08:42','EXPENSE','sep-savings')`,
	);
	await queryRaw(
		`INSERT INTO "DetachedFinancialRecord" ("id","userId","entityType","entityId","kind") VALUES ('sep-record','sep-owner','Transaction','sep-payment','CARD_PAYMENT')`,
	);
});
afterAll(() => closeDatabase());

test("a separated card payment stays protected from background updates", async () => {
	await expect(queryRaw(`UPDATE "Transaction" SET "amount"=1 WHERE "id"='sep-payment'`)).rejects.toThrow(
		"Separated financial history is protected",
	);
});

test("the owner turns a separated card payment into a transfer", async () => {
	const response = await send("PATCH", "sep-payment", {
		destinationFinancialAccountId: "sep-bank",
		originFinancialAccountId: "sep-savings",
		type: "TRANSFER",
	});
	expect(response.status).toBe(200);
	expect(await stored("sep-payment")).toMatchObject({
		destinationFinancialAccountId: "sep-bank",
		originFinancialAccountId: "sep-savings",
		type: "TRANSFER",
	});
	expect(await isProtected("sep-payment")).toBe(false);
});

test("the owner turns a separated card payment into a transfer to another person", async () => {
	const response = await send("PATCH", "sep-payment", {
		destinationFinancialAccountId: "sep-foreign",
		originFinancialAccountId: "sep-savings",
		type: "TRANSFER",
	});
	expect(response.status).toBe(200);
	const own = await stored("sep-payment");
	expect(own).toMatchObject({ counterpartFinancialAccountId: "sep-foreign", type: "TRANSFER" });
	expect(await stored(String(own?.counterpartTransactionId))).toMatchObject({
		destinationFinancialAccountId: "sep-foreign",
		userId: "sep-other",
	});
	expect(await isProtected("sep-payment")).toBe(false);
});

test("an edit that keeps the payment separated keeps its protection", async () => {
	const response = await send("PATCH", "sep-payment", { description: "Fatura de agosto" });
	expect(response.status).toBe(200);
	expect((await stored("sep-payment"))?.description).toBe("Fatura de agosto");
	expect(await isProtected("sep-payment")).toBe(true);
});

test("a transfer suggestion with a separated payment can be accepted", async () => {
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","originalAmount","bookingCurrency","currency","date","time","type","destinationFinancialAccountId") VALUES ('sep-income','sep-owner',2966.99,2966.99,'BRL','BRL','2026-08-19','08:42','INCOME','sep-bank')`,
	);
	const response = await send("POST", "sep-payment/transfer-suggestions/sep-income/accept");
	expect(response.status).toBe(200);
	const rows = await queryRaw(`SELECT * FROM "Transaction"`);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({
		destinationFinancialAccountId: "sep-bank",
		originFinancialAccountId: "sep-savings",
		type: "TRANSFER",
	});
	expect(await isProtected("sep-payment")).toBe(false);
});

test("an imported entry can be reconciled with a separated payment", async () => {
	await withTransaction(transaction =>
		persistReconciledImportItem(
			transaction,
			{
				amount: 2966.99,
				date: new Date("2026-08-20"),
				description: "Pagamento",
				destinationFinancialAccountId: null,
				externalId: null,
				fees: [],
				id: "sep-item",
				isHidden: false,
				isReconciled: true,
				originFinancialAccountId: "sep-savings",
				paymentCreditCardId: null,
				reconciledImportItemId: null,
				reconciledTransactionId: "sep-payment",
				storeName: null,
				time: null,
				transferCounterpartExternalId: null,
				type: "EXPENSE",
			},
			[],
			"sep-savings",
		),
	);
	expect((await stored("sep-payment"))?.description).toBe("Pagamento");
	expect(await isProtected("sep-payment")).toBe(true);
});
