import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "owner" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "owner" }));
const { AccountsController } = await import("../infra/elysia/AccountsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(AccountsController);
const call = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost/financial-accounts${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
		await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
	} finally {
		await client.end();
	}
});
beforeEach(async () => {
	await queryRaw(`DELETE FROM "CreditCardStatement"`);
	await queryRaw(`DELETE FROM "CreditCard"`);
	await queryRaw(`DELETE FROM "FinancialAccount"`);
	await queryRaw(`DELETE FROM "user"`);
	await queryRaw(`DELETE FROM "FinancialInstitution"`);
	await queryRaw(
		`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ('owner','Owner','owner@example.test',true,now(),now())`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type","yieldCurrency") VALUES ('cc','owner','Cartão','CREDIT_CARD','BRL')`,
	);
	await queryRaw(
		`INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('cc-card','cc',5000,10,17)`,
	);
	await queryRaw(
		`INSERT INTO "CreditCardStatement" ("id","creditCardId","statementDate","dueDate","totalAmount","paidAmount","isPaid","manualTotalAmount") VALUES ('stmt','cc-card','2026-12-10','2026-12-17',100,0,false,100)`,
	);
});
afterAll(() => closeDatabase());

test("editing days without a transition corrects the card and keeps the recorded invoice", async () => {
	const response = await call("PATCH", "/cc", {
		creditCard: { dueDay: 24, statementDay: 15 },
	});
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		creditCard: { calendarHistory: unknown; dueDay: number; statementDay: number };
	};
	expect(body.creditCard).toMatchObject({ dueDay: 24, statementDay: 15 });
	expect(body.creditCard.calendarHistory ?? null).toBeNull();
	const [statement] = await queryRaw<{ dueDate: string; statementDate: string }>(
		`SELECT "statementDate"::text AS "statementDate", "dueDate"::text AS "dueDate" FROM "CreditCardStatement" WHERE "id"='stmt'`,
	);
	expect(statement).toEqual({ dueDate: "2026-12-24", statementDate: "2026-12-10" });
});

test("a calendar transition that differs from the informed days is refused", async () => {
	const response = await call("PATCH", "/cc", {
		creditCard: {
			calendarTransition: {
				dueDay: 26,
				effectiveDate: "2026-12-20",
				firstDueDate: "2027-01-26",
				firstStatementDate: "2027-01-16",
				installmentMode: "PER_MONTH",
				statementDay: 16,
				transitionMode: "NEXT_CYCLE",
				workingDueDate: false,
			},
			dueDay: 25,
			statementDay: 15,
		},
	});
	expect(response.status).toBe(400);
	expect(await response.text()).toContain("Calendário da transição");
});
