import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import {
	type LoanContractBook,
	loanContractSummary,
	standingLoanReceipts,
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
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "lpc-owner" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "lpc-owner" }));
const realJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));

const { LoanContractsController } = await import("../infra/elysia/LoanContractsController");
const { TransactionsController } = await import("~/modules/transactions/infra/elysia/TransactionsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { insertLoanBook, loadLoanBook } = await import("../application/loan-contracts");
const app = new Elysia().use(GlobalPlugin).use(LoanContractsController).use(TransactionsController);
const terms = {
	amortization: "PRICE" as const,
	charges: [{ amount: 16.03, financed: true, name: "IOF", recurring: false }],
	currency: "BRL",
	dayCount: "ACTUAL_30" as const,
	discount: "PRESENT_VALUE" as const,
	firstDueDate: "2027-01-06",
	graceInterest: "PAY" as const,
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 600,
	rate: { fixedPeriod: "MONTHLY" as const, fixedRate: 3.75 },
	startDate: "2026-11-30",
	totalInstallments: 18,
	workingDueDate: true,
};
const send = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
const expenses = (id: string) =>
	queryRaw<{ amount: number }>(`SELECT "amount"::float AS "amount" FROM "Transaction" WHERE "id"=$1`, [id]);

/** Pays every installment of a new R$ 600 loan typing 135.17 instead of 635.17. */
async function mistypedPayoff() {
	const { loanId } = await withRawTransaction(() => insertLoanBook("lpc-owner", "lpc-bank", terms));
	const simulation = await (
		await send("POST", `/loans/${loanId}/simulate`, {
			date: "2026-12-25",
			mode: "PAYOFF",
			quotedAmount: 135.17,
		})
	).json();
	const pay = (acceptShortfall?: boolean) =>
		send("POST", `/loans/${loanId}/execute`, {
			booking: {
				acceptShortfall,
				accountAmount: null,
				accountId: "lpc-account",
				id: crypto.randomUUID(),
				time: "01:55",
			},
			simulation,
		});
	const refused = (await pay()).status;
	const [receipt, ...others] = ((await (await pay(true)).json()) as LoanContractBook).receipts;
	return {
		loanId,
		receiptId: receipt!.id,
		receipts: 1 + others.length,
		refused,
		transactionId: receipt!.transactionId!,
	};
}

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
			await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
		for (const script of ["account-transfer-guards", "data-sharing"])
			await client.query(
				await Bun.file(
					new URL(`../../../../../packages/sql/scripts/${script}.sql`, import.meta.url),
				).text(),
			);
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await client.query(
			`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") VALUES ('lpc-owner','Owner','lpc-owner@example.test',true,'BR',now(),now())`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('lpc-bank','Lpc Bank','lpc bank','BRL','{BR}','APPROVED',now())`,
		);
		await client.query(
			`WITH account AS (INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('lpc-account','lpc-owner','Conta','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM account`,
		);
	} finally {
		await client.end();
	}
}, 60_000);
afterAll(() => closeDatabase());

test("a payoff far below the debt is refused until its discount is confirmed", async () => {
	const { receipts, refused } = await mistypedPayoff();
	expect(refused).toBe(400);
	expect(receipts).toBe(1);
});

test("fixing the expense of a mistyped payoff fixes the contract too", async () => {
	const { loanId, transactionId } = await mistypedPayoff();
	const patched = await send("PATCH", `/transactions/${transactionId}`, { amount: "635.17" });
	expect(patched.status).toBe(200);
	const book = await loadLoanBook("lpc-owner", loanId);
	expect(book.receipts[0]).toMatchObject({ accountAmount: 635.17, amount: 635.17, transactionId });
	expect(loanContractSummary(book)).toMatchObject({
		paidInstallments: 18,
		totalInstallments: 18,
		totalPaid: 635.17,
	});
	const [row] = await queryRaw<{ total: number }>(
		`SELECT "totalPaid"::float AS "total" FROM "LoanPayment" WHERE "transactionId"=$1`,
		[transactionId],
	);
	expect(row!.total).toBe(635.17);
});

test("saving an expense that diverged before repairs the contract", async () => {
	const { loanId, transactionId } = await mistypedPayoff();
	await queryRaw(`UPDATE "Transaction" SET "amount"=635.17,"originalAmount"=635.17 WHERE "id"=$1`, [
		transactionId,
	]);
	expect((await send("PATCH", `/transactions/${transactionId}`, { amount: "635.17" })).status).toBe(200);
	expect(loanContractSummary(await loadLoanBook("lpc-owner", loanId)).totalPaid).toBe(635.17);
});

test("an expense that pays a loan cannot become something else", async () => {
	const { transactionId } = await mistypedPayoff();
	const patched = await send("PATCH", `/transactions/${transactionId}`, {
		destinationFinancialAccountId: "lpc-account",
		originFinancialAccountId: null,
		type: "INCOME",
	});
	expect(patched.status).toBe(409);
	const [row] = await queryRaw(`SELECT "type"::text AS "type" FROM "Transaction" WHERE "id"=$1`, [
		transactionId,
	]);
	expect(row).toEqual({ type: "EXPENSE" });
});

test("a settled contract keeps its terms when only its registration data is edited", async () => {
	const { loanId, transactionId } = await mistypedPayoff();
	const before = await loadLoanBook("lpc-owner", loanId);
	const edited = await send("PATCH", `/loans/${loanId}/contract`, {
		description: "Reforma",
		expectedRevision: before.revision,
		institutionId: "lpc-bank",
	});
	expect(edited.status).toBe(200);
	expect(await loadLoanBook("lpc-owner", loanId)).toEqual(before);
	const removed = await send("DELETE", `/transactions/${transactionId}`);
	expect(removed.status).toBe(200);
});

test("deleting the expense deletes the payment, unless the bank confirmed it", async () => {
	const { loanId, receiptId, transactionId } = await mistypedPayoff();
	const { revision } = await loadLoanBook("lpc-owner", loanId);
	const throughContract = `/loans/${loanId}/receipts/${receiptId}?expectedRevision=${revision}`;
	expect((await send("DELETE", throughContract)).status).toBe(409);

	await queryRaw(
		`INSERT INTO "TransactionExternalReference" ("financialAccountId","externalId","transactionId") VALUES ('lpc-account','lpc-external',$1)`,
		[transactionId],
	);
	expect((await send("DELETE", `/transactions/${transactionId}`)).status).toBe(409);
	expect(await expenses(transactionId)).toEqual([{ amount: 135.17 }]);
	expect(standingLoanReceipts(await loadLoanBook("lpc-owner", loanId))).toHaveLength(1);

	await queryRaw(`DELETE FROM "TransactionExternalReference" WHERE "transactionId"=$1`, [transactionId]);
	expect((await send("DELETE", `/transactions/${transactionId}`)).status).toBe(200);
	expect(await expenses(transactionId)).toEqual([]);
	const open = await loadLoanBook("lpc-owner", loanId);
	expect(standingLoanReceipts(open)).toEqual([]);
	expect(loanContractSummary(open)).toMatchObject({ remainingInstallments: 18, totalPaid: 0 });
	expect(
		await queryRaw(`SELECT 1 FROM "LoanPayment" WHERE "loanId"=$1 AND "paidDate" IS NOT NULL`, [loanId]),
	).toEqual([]);
});

test("a payment without an expense is deleted through the contract", async () => {
	const { loanId } = await withRawTransaction(() => insertLoanBook("lpc-owner", "lpc-bank", terms));
	const paid = (await (
		await send("POST", `/loans/${loanId}/receipts`, {
			amount: 10,
			booking: { accountAmount: null, accountId: null, id: crypto.randomUUID() },
			date: "2026-12-25",
			expectedRevision: 1,
		})
	).json()) as LoanContractBook;
	const remove = (revision: number) =>
		send("DELETE", `/loans/${loanId}/receipts/${paid.receipts[0]!.id}?expectedRevision=${revision}`);
	expect((await remove(paid.revision - 1)).status).toBe(409);
	expect((await remove(paid.revision)).status).toBe(200);
	expect(standingLoanReceipts(await loadLoanBook("lpc-owner", loanId))).toEqual([]);
});
