import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { type LoanContractBook, loanContractSummary } from "@zaimu/finance/loan-contract";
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
const send = (method: string, path: string, body: unknown) =>
	app.handle(
		new Request(`http://localhost${path}`, {
			body: JSON.stringify(body),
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
	const { loanId, receiptId } = await mistypedPayoff();
	const before = await loadLoanBook("lpc-owner", loanId);
	const edited = await send("PATCH", `/loans/${loanId}/contract`, {
		description: "Reforma",
		expectedRevision: before.revision,
		institutionId: "lpc-bank",
	});
	expect(edited.status).toBe(200);
	expect(await loadLoanBook("lpc-owner", loanId)).toEqual(before);
	const reversed = await send("POST", `/loans/${loanId}/reverse`, {
		date: "2026-12-27",
		expectedRevision: before.revision,
		id: crypto.randomUUID(),
		receiptId,
	});
	expect(reversed.status).toBe(200);
});

test("reversing keeps an expense the bank confirmed and removes one it did not", async () => {
	for (const confirmed of [true, false]) {
		const { loanId, receiptId, transactionId } = await mistypedPayoff();
		if (confirmed)
			await queryRaw(
				`INSERT INTO "TransactionExternalReference" ("financialAccountId","externalId","transactionId") VALUES ('lpc-account','lpc-external',$1)`,
				[transactionId],
			);
		const { revision } = await loadLoanBook("lpc-owner", loanId);
		const reversed = await send("POST", `/loans/${loanId}/reverse`, {
			date: "2026-12-27",
			expectedRevision: revision,
			id: crypto.randomUUID(),
			receiptId,
		});
		expect(reversed.status).toBe(200);
		expect(await expenses(transactionId)).toEqual(confirmed ? [{ amount: 135.17 }] : []);
		const linked = await queryRaw(
			`SELECT 1 FROM "LoanPayment" WHERE "loanId"=$1 AND ("transactionId" IS NOT NULL OR ($2 AND "financialAccountId" IS NOT NULL))`,
			[loanId, confirmed],
		);
		expect(linked).toHaveLength(0);
	}
});
