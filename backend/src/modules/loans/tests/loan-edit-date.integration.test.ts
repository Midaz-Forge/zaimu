import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { installBusinessClock } from "@zaimu/finance/time-zone";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, withRawTransaction } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "led-owner" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "led-owner" }));

const { LoanContractsController } = await import("../infra/elysia/LoanContractsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { insertLoanBook } = await import("../application/loan-contracts");
const app = new Elysia().use(GlobalPlugin).use(LoanContractsController);
const terms = {
	amortization: "PRICE" as const,
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE" as const,
	firstDueDate: "2027-01-10",
	graceInterest: "PAY" as const,
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 1000,
	rate: { fixedPeriod: "MONTHLY" as const, fixedRate: 2 },
	startDate: "2026-12-10",
	totalInstallments: 12,
};
let restoreClock: () => void;

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		for (const script of ["account-transfer-guards", "data-sharing"])
			await client.query(
				await Bun.file(
					new URL(`../../../../../packages/sql/scripts/${script}.sql`, import.meta.url),
				).text(),
			);
		await client.query(
			`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") VALUES ('led-owner','Owner','led-owner@example.test',true,'BR',now(),now())`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('led-bank','Led Bank','led bank','BRL','{BR}','APPROVED',now())`,
		);
	} finally {
		await client.end();
	}
	// 22:00 of 24/12 in Brazil, already 25/12 in UTC.
	restoreClock = installBusinessClock(() => new Date("2026-12-25T01:00:00Z"));
});
afterAll(async () => {
	restoreClock();
	await closeDatabase();
});

test("an edit takes effect on the owner's day, so an advance dated today is still accepted", async () => {
	const book = await withRawTransaction(() => insertLoanBook("led-owner", "led-bank", terms));
	const call = (method: string, path: string, body: unknown) =>
		app.handle(
			new Request(`http://localhost/loans/${book.loanId}${path}`, {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method,
			}),
		);
	const edited = await call("PATCH", "/contract", {
		expectedRevision: book.revision,
		institutionId: "led-bank",
		terms,
	});
	expect(edited.status).toBe(200);
	const { versions } = (await edited.json()) as { versions: { effectiveDate: string }[] };
	expect(versions.at(-1)!.effectiveDate).toBe("2026-12-24");
	const simulated = await call("POST", "/simulate", { count: 1, date: "2026-12-24", mode: "FRONT" });
	expect(simulated.status).toBe(200);
});
