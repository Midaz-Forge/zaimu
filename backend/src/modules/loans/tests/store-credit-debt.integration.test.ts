import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import type { LoanContractBook, LoanSimulation } from "@zaimu/finance/loan-contract";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "scd-owner" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "scd-owner" }));

const { LoanContractsController } = await import("../infra/elysia/LoanContractsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(LoanContractsController);
const purchase = {
	storeName: "Shopee",
	terms: {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-10",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 300,
		rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
		startDate: "2026-12-10",
		totalInstallments: 3,
	},
};
const call = (method: string, path: string, body: unknown) =>
	app.handle(
		new Request(`http://localhost/loans${path}`, {
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
const create = async (extra: object = {}) => {
	const response = await call("POST", "/contracts", { ...purchase, ...extra });
	if (response.status !== 200) throw new Error(`Purchase not created: ${await response.text()}`);
	return (await response.json()) as LoanContractBook;
};
const debt = async (loanId: string) =>
	(
		await queryRaw<{ amount: string; debtPersonId: string; description: string }>(
			'SELECT e."amount",e."debtPersonId",e."description" FROM "Loan" l JOIN "DebtEvent" e ON e."id"=l."debtEventId" WHERE l."id"=$1',
			[loanId],
		)
	)[0];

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
			`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") VALUES ('scd-owner','Owner','scd-owner@example.test',true,'BR',now(),now())`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('scd-bank','Scd Bank','scd bank','BRL','{BR}','APPROVED',now())`,
		);
		await client.query(
			`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName","updatedAt") VALUES ('scd-friend','scd-owner','Friend','friend',now())`,
		);
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","type","updatedAt") VALUES ('scd-acc','scd-owner','CHECKING',now())`,
		);
		await client.query(
			`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode",balance) VALUES ('scd-acc','BRL',0)`,
		);
		await client.query(
			`INSERT INTO "Recurrence" ("id","userId","name","amount","unit","movement","startDate","destinationFinancialAccountId","updatedAt") VALUES ('scd-salary','scd-owner','Salário',300,'MONTH','INCOME','2026-12-01','scd-acc',now())`,
		);
	} finally {
		await client.end();
	}
});
afterAll(() => closeDatabase());

test("a store credit purchase is created with its debt, which follows a discounted advance", async () => {
	const { loanId } = await create({ debtPersonId: "scd-friend" });
	expect(await debt(loanId)).toMatchObject({
		debtPersonId: "scd-friend",
		description: "Shopee",
	});
	expect(Number((await debt(loanId))?.amount)).toBe(300);

	const simulated = await call("POST", `/${loanId}/simulate`, {
		count: 2,
		date: "2026-12-24",
		mode: "BACK",
		quotedAmount: 170,
	});
	expect(simulated.status).toBe(200);
	const simulation = (await simulated.json()) as LoanSimulation;
	const executed = await call("POST", `/${loanId}/execute`, {
		booking: {
			acceptShortfall: true,
			accountAmount: null,
			accountId: null,
			id: crypto.randomUUID(),
		},
		simulation,
	});
	expect(executed.status).toBe(200);
	expect(Number((await debt(loanId))?.amount)).toBe(270);
});

test("an unknown debt person leaves no purchase behind", async () => {
	const count = async () => (await queryRaw<{ n: string }>('SELECT COUNT(*) AS "n" FROM "Loan"'))[0]?.n;
	const before = await count();
	const response = await call("POST", "/contracts", { ...purchase, debtPersonId: "missing" });
	expect(response.status).toBe(404);
	expect(await count()).toBe(before);
});

test("a saved store credit purchase is edited without an institution and can gain a debt", async () => {
	const book = await create();
	const edited = await call("PATCH", `/${book.loanId}/contract`, {
		expectedRevision: book.revision,
		institutionId: null,
	});
	expect(edited.status).toBe(200);
	expect((await call("PATCH", `/${book.loanId}/debt`, { debtPersonId: "scd-friend" })).status).toBe(200);
	expect(Number((await debt(book.loanId))?.amount)).toBe(300);

	// The store is the creditor: renaming it renames the lender and the debt.
	const renamed = await call("PATCH", `/${book.loanId}/purchase`, { storeName: "Amazon", time: null });
	expect(renamed.status).toBe(200);
	const [loan] = await queryRaw<{ lender: string }>('SELECT "lender" FROM "Loan" WHERE "id"=$1', [
		book.loanId,
	]);
	expect(loan?.lender).toBe("Amazon");
	expect((await debt(book.loanId))?.description).toBe("Amazon");
});

test("a contract with an institution cannot lose it", async () => {
	const book = await create({ institutionId: "scd-bank" });
	const response = await call("PATCH", `/${book.loanId}/contract`, {
		expectedRevision: book.revision,
		institutionId: null,
	});
	expect(response.status).toBe(400);
});

test("store credit has no payment account nor payroll deduction", async () => {
	const count = async () => (await queryRaw<{ n: string }>('SELECT COUNT(*) AS "n" FROM "Loan"'))[0]?.n;
	const before = await count();
	const rejectedCreate = await call("POST", "/contracts", {
		...purchase,
		paymentAccountId: "scd-acc",
	});
	expect(rejectedCreate.status).toBe(400);
	expect(await rejectedCreate.text()).toContain("conta de pagamento");
	expect(await count()).toBe(before);

	const book = await create();
	const rejectedPayment = await call("PATCH", `/${book.loanId}/contract`, {
		expectedRevision: book.revision,
		institutionId: null,
		paymentAccountId: "scd-acc",
	});
	expect(rejectedPayment.status).toBe(400);
	const rejectedPayroll = await call("PATCH", `/${book.loanId}/recurrence`, {
		backfill: false,
		recurrenceId: "scd-salary",
	});
	expect(rejectedPayroll.status).toBe(400);
	expect(await rejectedPayroll.text()).toContain("desconto em folha");
	const [loan] = await queryRaw<{ paymentAccountId: string | null; recurrenceId: string | null }>(
		'SELECT "paymentAccountId","recurrenceId" FROM "Loan" WHERE "id"=$1',
		[book.loanId],
	);
	expect(loan).toEqual({ paymentAccountId: null, recurrenceId: null });
});
