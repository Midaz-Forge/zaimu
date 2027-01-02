import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import {
	activeLoanVersion,
	contractedLoanTerms,
	loanContractSummary,
	outstandingLoanSchedule,
} from "@zaimu/finance/loan-contract";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw, withRawTransaction } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "lso-editor" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "lso-editor" }));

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
			`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") VALUES ('lso-owner','Owner','lso-owner@example.test',true,'BR',now(),now()),('lso-editor','Editor','lso-editor@example.test',true,'BR',now(),now())`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('lso-bank','Lso Bank','lso bank','BRL','{BR}','APPROVED',now())`,
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type","updatedAt") VALUES ('lso-account','lso-owner','Conta','CHECKING',now())`,
		);
		await client.query(
			`INSERT INTO "Transaction" ("id","userId","amount","bookingCurrency","date","type","originFinancialAccountId","updatedAt") VALUES ('lso-expense','lso-owner',50,'BRL','2026-12-24','EXPENSE','lso-account',now())`,
		);
		await client.query(
			`INSERT INTO "Contact" ("id","requesterId","recipientId","status") VALUES ('lso-contact','lso-owner','lso-editor','ACCEPTED')`,
		);
		await client.query(
			`INSERT INTO "DataShare" ("id","ownerId","recipientId","contactId","status") VALUES ('lso-share','lso-owner','lso-editor','lso-contact','ACCEPTED')`,
		);
		await client.query(
			`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","resourceType") VALUES ('lso-rule','lso-share','RESOURCE_TYPE','EDIT','LOANS'),('lso-rule-tx','lso-share','RESOURCE_TYPE','EDIT','CHECKING_ACCOUNTS')`,
		);
	} finally {
		await client.end();
	}
});
afterAll(() => closeDatabase());

test("a recipient with edit permission simulates and pays a shared loan without picking a view", async () => {
	const book = await withRawTransaction(() => insertLoanBook("lso-owner", "lso-bank", terms));
	const call = (path: string, body: unknown) =>
		app.handle(
			new Request(`http://localhost/loans/${book.loanId}${path}`, {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method: "POST",
			}),
		);
	const simulated = await call("/simulate", {
		count: 1,
		date: "2026-12-24",
		mode: "FRONT",
		quotedAmount: 90,
	});
	expect(simulated.status).toBe(200);
	const executed = await call("/execute", {
		booking: { accountAmount: null, accountId: null, id: crypto.randomUUID() },
		simulation: await simulated.json(),
	});
	expect(executed.status).toBe(200);
});

test("an advance without the creditor's quote books the calculated value", async () => {
	const book = await withRawTransaction(() => insertLoanBook("lso-owner", "lso-bank", terms));
	const call = (path: string, body: unknown) =>
		app.handle(
			new Request(`http://localhost/loans/${book.loanId}${path}`, {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method: "POST",
			}),
		);
	const simulated = await call("/simulate", { count: 1, date: "2026-12-24", mode: "FRONT" });
	const simulation = (await simulated.json()) as { amount: number };
	const executed = await call("/execute", {
		booking: { accountAmount: null, accountId: null, id: crypto.randomUUID() },
		simulation,
	});
	expect(executed.status).toBe(200);
	const saved = (await executed.json()) as { receipts: { amount: number }[] };
	expect(saved.receipts.at(-1)?.amount).toBe(simulation.amount);
});

test("a recipient with edit permission associates the owner's expense with a shared loan", async () => {
	const book = await withRawTransaction(() => insertLoanBook("lso-owner", "lso-bank", terms));
	const response = await app.handle(
		new Request(`http://localhost/loans/${book.loanId}/associate-transaction`, {
			body: JSON.stringify({ expectedRevision: book.revision, transactionId: "lso-expense" }),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
	expect(response.status).toBe(200);
	const associated = (await response.json()) as typeof book;
	const added = associated.receipts.at(-1)!;
	expect(added).toMatchObject({ amount: 50, kind: "ADVANCE", transactionId: "lso-expense" });
	expect(added.allocations[0]!.discount).toBeGreaterThan(0);
	expect(outstandingLoanSchedule(associated)).toHaveLength(11);
	expect(activeLoanVersion(associated).terms).toEqual(activeLoanVersion(book).terms);
});

test("associating an expense settles whole installments as an anticipation without changing the contract", async () => {
	const payoffTerms = {
		...terms,
		firstDueDate: "2027-01-10",
		principalAmount: 34.9,
		rate: { fixedPeriod: "MONTHLY" as const, fixedRate: 0 },
		startDate: "2026-12-10",
		totalInstallments: 1,
	};
	const book = await withRawTransaction(() => insertLoanBook("lso-owner", "lso-bank", payoffTerms));
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","bookingCurrency","date","type","originFinancialAccountId","updatedAt") VALUES ('lso-payoff','lso-owner',31.86,'BRL','2026-12-24','EXPENSE','lso-account',now())`,
	);
	const response = await app.handle(
		new Request(`http://localhost/loans/${book.loanId}/associate-transaction`, {
			body: JSON.stringify({ expectedRevision: book.revision, transactionId: "lso-payoff" }),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
	expect(response.status).toBe(200);
	const associated = (await response.json()) as typeof book;
	expect(associated.receipts.at(-1)).toMatchObject({
		amount: 31.86,
		kind: "PAYOFF",
		transactionId: "lso-payoff",
	});
	expect(associated.receipts.at(-1)!.allocations[0]!.discount).toBe(3.04);
	expect(outstandingLoanSchedule(associated)).toEqual([]);
	expect(contractedLoanTerms(associated)).toEqual(contractedLoanTerms(book));
	expect(activeLoanVersion(associated).terms).toEqual(activeLoanVersion(book).terms);
	expect(loanContractSummary(associated)).toMatchObject({
		paidInstallments: 1,
		remainingInstallments: 0,
		totalInstallments: 1,
		totalPaid: 31.86,
	});
});

test("associating an expense can settle the last pending installments instead", async () => {
	const book = await withRawTransaction(() => insertLoanBook("lso-owner", "lso-bank", terms));
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","bookingCurrency","date","type","originFinancialAccountId","updatedAt") VALUES ('lso-last','lso-owner',50,'BRL','2026-12-24','EXPENSE','lso-account',now())`,
	);
	const response = await app.handle(
		new Request(`http://localhost/loans/${book.loanId}/associate-transaction`, {
			body: JSON.stringify({
				expectedRevision: book.revision,
				mode: "BACK",
				transactionId: "lso-last",
			}),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
	expect(response.status).toBe(200);
	const associated = (await response.json()) as typeof book;
	expect(associated.receipts.at(-1)).toMatchObject({ amount: 50, kind: "ADVANCE" });
	expect(associated.receipts.at(-1)!.allocations[0]!.installmentId).toBe(
		book.versions[0]!.schedule.at(-1)!.id,
	);
	expect(outstandingLoanSchedule(associated).length).toBe(11);
	expect(outstandingLoanSchedule(associated)[0]!.number).toBe(1);
	expect(outstandingLoanSchedule(associated).at(-1)!.number).toBe(11);
	expect(activeLoanVersion(associated).terms).toEqual(activeLoanVersion(book).terms);
});
