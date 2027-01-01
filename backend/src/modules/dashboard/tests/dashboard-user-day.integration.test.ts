import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { installBusinessClock } from "@zaimu/finance/time-zone";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
requireFixtureUrl("CACHE_TEST_REDIS_URL");
const userId = "dud-owner";
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
// 22:03 on 31/12 in São Paulo, already 01/01 on the UTC server.
let clock = new Date("2027-01-01T01:03:00.000Z");
const restoreClock = installBusinessClock(() => clock);

const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => userId }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => userId }));
const { DashboardController } = await import("../infra/elysia/DashboardController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(DashboardController);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
		await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await client.query(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt","preferredCurrency","preferredCountry") VALUES ($1,$1,'dud@example.test',true,now(),now(),'BRL','BR')`,
			[userId],
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type","yieldCurrency") VALUES ('dud-acc',$1,'Conta','CHECKING','BRL')`,
			[userId],
		);
		await client.query(
			`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('dud-acc','BRL',0)`,
		);
		await client.query(
			`INSERT INTO "Recurrence" ("id","userId","name","amount","currency","movement","unit","interval","dayOfMonth","startDate","materializedThrough","destinationFinancialAccountId","updatedAt") VALUES ('dud-salary',$1,'Salário',1000,'BRL','INCOME','MONTH',1,1,'2027-01-01','2026-12-31','dud-acc',now())`,
			[userId],
		);
	} finally {
		await client.end();
	}
});
afterAll(async () => {
	restoreClock();
	await closeDatabase();
});

const dashboard = async () => {
	const response = await app.handle(new Request("http://localhost/dashboard/"));
	return {
		body: (await response.json()) as {
			forecasts: { date: string; name: string }[];
			period: { endDate: string };
			projectedCashFlowUntilMonthEnd: { income: number };
		},
		cache: response.headers.get("x-cache"),
		status: response.status,
	};
};

test("the dashboard turns the day and the month at the user's midnight, not at UTC midnight", async () => {
	const { body, status } = await dashboard();
	expect(status).toBe(200);
	expect(body.period.endDate).toBe("2026-12-31");
	expect(body.projectedCashFlowUntilMonthEnd.income).toBe(0);
	expect(body.forecasts).toMatchObject([{ date: "2027-01-01", name: "Salário" }]);

	clock = new Date("2027-01-01T03:00:00.000Z");
	const next = await dashboard();
	expect(next.status).toBe(200);
	expect(next.cache).toBe("MISS");
	expect(next.body.period.endDate).toBe("2027-01-31");
});
