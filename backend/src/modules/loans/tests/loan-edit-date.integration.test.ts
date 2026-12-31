import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { installBusinessClock } from "@zaimu/finance/time-zone";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw, withRawTransaction } from "sql";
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
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await client.query(
			`WITH account AS (INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('led-account','led-owner','Conta','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM account`,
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
		terms: { ...terms, rate: { ...terms.rate, fixedRate: 3 } },
	});
	expect(edited.status).toBe(200);
	const saved = (await edited.json()) as {
		revision: number;
		versions: { effectiveDate: string; terms: { rate: { fixedRate: number } } }[];
	};
	// The correction replaces the contract in place instead of recording another version.
	expect(saved.versions).toHaveLength(1);
	expect(saved.revision).toBe(book.revision + 1);
	expect(saved.versions[0]!.terms.rate.fixedRate).toBe(3);
	expect(saved.versions[0]!.effectiveDate).toBe("2026-12-24");
	const simulated = await call("POST", "/simulate", { count: 1, date: "2026-12-24", mode: "FRONT" });
	expect(simulated.status).toBe(200);
});

test("saving unchanged conditions adds no version and keeps earlier payments associable", async () => {
	const book = await withRawTransaction(() => insertLoanBook("led-owner", "led-bank", terms));
	const call = (method: string, path: string, body: unknown) =>
		app.handle(
			new Request(`http://localhost/loans/${book.loanId}${path}`, {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method,
			}),
		);
	// The editor resends the active terms even when only registration data changed.
	const edited = await call("PATCH", "/contract", {
		expectedRevision: book.revision,
		institutionId: "led-bank",
		terms,
	});
	expect(edited.status).toBe(200);
	const saved = (await edited.json()) as { revision: number; versions: unknown[] };
	expect(saved.revision).toBe(book.revision);
	expect(saved.versions).toHaveLength(1);
	const transactionId = crypto.randomUUID();
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","currency","bookingCurrency","date","originFinancialAccountId","updatedAt") VALUES ($1,'led-owner','EXPENSE',100,'BRL','BRL','2026-12-01','led-account',now())`,
		[transactionId],
	);
	const associated = await call("POST", "/associate-transaction", {
		expectedRevision: saved.revision,
		transactionId,
	});
	expect(associated.status).toBe(200);
});

test("a bank-synced loan locks the conditions the bank confirmed while keeping the rest editable", async () => {
	const book = await withRawTransaction(() => insertLoanBook("led-owner", "led-bank", terms));
	await queryRaw(
		`INSERT INTO "BankSyncLoan" ("id","userId","provider","identity","state","snapshot","loanId") VALUES ('led-sync','led-owner','polp','led-contract','LINKED','{}'::json,$1)`,
		[book.loanId],
	);
	const call = (method: string, path: string, body: unknown) =>
		app.handle(
			new Request(`http://localhost/loans/${book.loanId}${path}`, {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method,
			}),
		);
	const rejectedRate = await call("PATCH", "/contract", {
		expectedRevision: book.revision,
		institutionId: "led-bank",
		terms: { ...terms, rate: { ...terms.rate, fixedRate: 3 } },
	});
	expect(rejectedRate.status).toBe(409);
	expect(await rejectedRate.text()).toContain("juros e correção");
	const rejectedPrincipal = await call("PATCH", "/contract", {
		expectedRevision: book.revision,
		institutionId: "led-bank",
		terms: { ...terms, principalAmount: 900 },
	});
	expect(rejectedPrincipal.status).toBe(409);
	expect(await rejectedPrincipal.text()).toContain("principal");
	const edited = await call("PATCH", "/contract", {
		description: "Reforma",
		expectedRevision: book.revision,
		institutionId: "led-bank",
		terms: { ...terms, lateFinePercent: 1 },
	});
	expect(edited.status).toBe(200);
	const saved = (await edited.json()) as {
		revision: number;
		versions: { terms: { lateFinePercent: number } }[];
	};
	expect(saved.revision).toBe(book.revision + 1);
	expect(saved.versions.at(-1)!.terms.lateFinePercent).toBe(1);
	// Embedded financed charges subtract from the locked principal, keeping the financed total.
	const embedded = await call("PATCH", "/contract", {
		expectedRevision: saved.revision,
		institutionId: "led-bank",
		terms: {
			...terms,
			charges: [{ amount: 50, financed: true, name: "IOF", recurring: false }],
			lateFinePercent: 1,
			principalAmount: 950,
		},
	});
	expect(embedded.status).toBe(200);
	const withCharge = (await embedded.json()) as {
		revision: number;
		versions: { terms: { principalAmount: number } }[];
	};
	expect(withCharge.versions.at(-1)!.terms.principalAmount).toBe(950);
	// Registration data saves without touching the conditions.
	const kept = await call("PATCH", "/contract", {
		description: "Reforma 2",
		expectedRevision: withCharge.revision,
		institutionId: "led-bank",
		terms: {
			...terms,
			charges: [{ amount: 50, financed: true, name: "IOF", recurring: false }],
			lateFinePercent: 1,
			principalAmount: 950,
		},
	});
	expect(kept.status).toBe(200);
	expect(((await kept.json()) as { revision: number }).revision).toBe(withCharge.revision);
});
