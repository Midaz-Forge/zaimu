import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, withRawTransaction } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
let actor = "spm-editor";
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => actor }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => actor }));

const { LoanContractsController } = await import("~/modules/loans/infra/elysia/LoanContractsController");
const { TransactionsController } = await import("~/modules/transactions/infra/elysia/TransactionsController");
const { DebtsController } = await import("~/modules/debts/infra/elysia/DebtsController");
const { TransactionImportsController } =
	await import("~/modules/transaction-imports/infra/elysia/TransactionImportsController");
const { CreditCardsController } = await import("~/modules/creditCards/infra/elysia/CreditCardsController");
const { RecurringController } = await import("~/modules/recurring/infra/elysia/RecurringController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { insertLoanBook } = await import("~/modules/loans/application/loan-contracts");
const app = new Elysia()
	.use(GlobalPlugin)
	.use(LoanContractsController)
	.use(TransactionsController)
	.use(DebtsController)
	.use(TransactionImportsController)
	.use(CreditCardsController)
	.use(RecurringController);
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
beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
			await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
		// Credit functions and views come from the migrations, not the contract; the statement reads them.
		const migrations = new URL("../../../../../packages/sql/migrations/app/", import.meta.url);
		const baseline = await Bun.file(
			new URL("20261103T0015_native_format_baseline/custom-objects.ts", migrations),
		).text();
		for (const [, statement] of baseline.matchAll(
			/`(CREATE (?:OR REPLACE FUNCTION public\.(?!zaimu_|cuid2)\w+|VIEW public\."(?!CreditEntry"|CreditConsumption")\w+" AS)[\s\S]*?)`,\n\t\t"/g,
		))
			await client.query(statement!);
		await client.query(
			await Bun.file(
				new URL("20261217T1421_drop_credit_purchase_fee_columns/credit-views.sql", migrations),
			).text(),
		);
		for (const script of ["account-transfer-guards", "data-sharing"])
			await client.query(
				await Bun.file(
					new URL(`../../../../../packages/sql/scripts/${script}.sql`, import.meta.url),
				).text(),
			);
		await client.query(
			`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") SELECT id,id,id||'@example.test',true,'BR',now(),now() FROM unnest(ARRAY['spm-owner','spm-editor','spm-viewer']) id`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('spm-bank','Spm Bank','spm bank','BRL','{BR}','APPROVED',now())`,
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type","updatedAt") VALUES ('spm-checking','spm-owner','Conta','CHECKING',now()),('spm-private','spm-owner','Privada','SAVINGS',now()),('spm-card-account','spm-owner','Cartão','CREDIT_CARD',now())`,
		);
		await client.query(
			`INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('spm-card','spm-card-account',1000,10,20)`,
		);
		await client.query(
			`INSERT INTO "Transaction" ("id","userId","amount","bookingCurrency","date","type","originFinancialAccountId","updatedAt") VALUES ('spm-expense','spm-owner',50,'BRL','2026-12-24','EXPENSE','spm-checking',now()),('spm-secret','spm-owner',70,'BRL','2026-12-24','EXPENSE','spm-private',now())`,
		);
		await client.query(
			`INSERT INTO "Recurrence" ("id","userId","name","amount","movement","unit","startDate","updatedAt") VALUES ('spm-recurrence','spm-owner','Aluguel','70','EXPENSE','MONTH','2026-12-24',now())`,
		);
		await client.query(
			`INSERT INTO "Contact" ("id","requesterId","recipientId","status") VALUES ('spm-contact-edit','spm-owner','spm-editor','ACCEPTED'),('spm-contact-view','spm-owner','spm-viewer','ACCEPTED')`,
		);
		await client.query(
			`INSERT INTO "DataShare" ("id","ownerId","recipientId","contactId","status") VALUES ('spm-edit','spm-owner','spm-editor','spm-contact-edit','ACCEPTED'),('spm-view','spm-owner','spm-viewer','spm-contact-view','ACCEPTED')`,
		);
		await client.query(
			`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","resourceType") SELECT 'spm-rule-'||kind,'spm-edit','RESOURCE_TYPE','EDIT',kind FROM unnest(ARRAY['LOANS','CHECKING_ACCOUNTS','CREDIT_CARDS','RECURRING']) kind`,
		);
		await client.query(
			`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","resourceType") VALUES ('spm-rule-view','spm-view','RESOURCE_TYPE','VIEW','CHECKING_ACCOUNTS')`,
		);
	} finally {
		await client.end();
	}
});
afterAll(() => closeDatabase());

const call = (as: string, path: string, body?: unknown) => {
	actor = as;
	return app.handle(
		new Request(`http://localhost${path}`, {
			...(body instanceof FormData
				? { body, method: "POST" }
				: body
					? {
							body: JSON.stringify(body),
							headers: { "content-type": "application/json" },
							method: "POST",
						}
					: {}),
		}),
	);
};

test("a shared account's statement and records open without picking a view", async () => {
	const statement = await call("spm-viewer", "/transactions/?financialAccountId=spm-checking");
	expect(statement.status).toBe(200);
	expect(await statement.text()).toContain("spm-expense");
	expect((await call("spm-viewer", "/transactions/spm-expense")).status).toBe(200);
	expect((await call("spm-viewer", "/transactions/spm-secret")).status).toBe(404);
	expect((await call("spm-viewer", "/transactions/?financialAccountId=spm-private")).status).toBe(404);
});

test("only edit permission creates people in the owner's debt ledger", async () => {
	const path = "/debts/owners/spm-owner/people";
	expect((await call("spm-viewer", path, { name: "Intruso" })).status).toBe(404);
	expect((await call("spm-editor", path, { name: "Fulano" })).status).toBe(200);
});

test("statement imports stay with the account owner", async () => {
	const form = new FormData();
	form.set("financialAccountId", "spm-checking");
	form.set("provider", "NUBANK");
	form.append("files", new File(["a,b"], "extrato.csv", { type: "text/csv" }));
	expect((await call("spm-editor", "/transaction-imports/batch", form)).status).toBe(403);
});

test("a loan or card recipient cannot debit an account that was not shared", async () => {
	const book = await withRawTransaction(() => insertLoanBook("spm-owner", "spm-bank", terms));
	const simulation = await (
		await call("spm-editor", `/loans/${book.loanId}/simulate`, {
			count: 1,
			date: "2026-12-24",
			mode: "FRONT",
			quotedAmount: 90,
		})
	).json();
	const booking = { accountAmount: null, accountId: "spm-private", id: crypto.randomUUID() };
	expect((await call("spm-editor", `/loans/${book.loanId}/execute`, { booking, simulation })).status).toBe(
		404,
	);
	const confirmed = await call("spm-editor", "/credit-cards/spm-card/payment-suggestions/confirm", {
		amount: 10,
		attemptId: crypto.randomUUID(),
		date: "2026-12-24",
		financialAccountId: "spm-private",
		statementId: "spm-statement",
	});
	expect(confirmed.status).toBe(404);
});

test("a recurrence recipient cannot link a record that was not shared", async () => {
	const response = await call("spm-editor", "/recurring/spm-recurrence/associate", {
		date: "2026-12-24",
		kind: "TRANSACTION",
		recordId: "spm-secret",
	});
	expect(response.status).toBe(404);
});
