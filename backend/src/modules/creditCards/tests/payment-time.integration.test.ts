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
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "owner" }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => "owner" }));

const { CreditCardsController } = await import("../infra/elysia/CreditCardsController");
const { LoanContractsController } = await import("~/modules/loans/infra/elysia/LoanContractsController");
const { insertLoanBook } = await import("~/modules/loans/application/loan-contracts");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(CreditCardsController).use(LoanContractsController);
let client: Client;
let restoreClock: () => void;

beforeAll(async () => {
	client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(client, contract);
	for (const script of ["account-transfer-guards", "data-sharing"])
		await client.query(
			await Bun.file(
				new URL(`../../../../../packages/sql/scripts/${script}.sql`, import.meta.url),
			).text(),
		);
	await client.query(`INSERT INTO "user" ("id","name","email","emailVerified","preferredCountry","createdAt","updatedAt") VALUES ('owner','Owner','owner@example.test',true,'BR',now(),now());
 INSERT INTO "FinancialInstitution" ("id","name","normalizedName","currency","operatingCountryCodes","status","updatedAt") VALUES ('bank','Bank','bank','BRL','{BR}','APPROVED',now());
 INSERT INTO "FinancialAccount" (id,"userId",name,type,"isPrimary") VALUES ('payer','owner','Payer','CHECKING',true),('card-account','owner','Card','CREDIT_CARD',false);
 INSERT INTO "Asset" (code,kind,name,decimals) VALUES ('BRL','FIAT','Real',2) ON CONFLICT DO NOTHING;
 INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode",balance) VALUES ('payer','BRL',500),('card-account','BRL',0);
 INSERT INTO "CreditCard" (id,"financialAccountId","creditLimit","statementDay","dueDay") VALUES ('card','card-account',1000,20,28)`);
	// 15:30 in Brazil.
	restoreClock = installBusinessClock(() => new Date("2026-12-24T18:30:00Z"));
});
afterAll(async () => {
	restoreClock?.();
	await client?.end();
	await closeDatabase();
});

const post = async (path: string, body: unknown) => {
	const response = await app.handle(
		new Request(`http://localhost${path}`, {
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
	const result = await response.json();
	if (!response.ok) throw new Error(`${path} ${response.status}: ${JSON.stringify(result)}`);
	return result as any;
};
const storedTime = async (where: string) =>
	(await client.query(`SELECT "time"::text AS "time" FROM "Transaction" WHERE ${where}`)).rows[0]?.time;
// Omitted means now on the owner's clock; null means the payment has no time.
const cases = [
	[undefined, "15:30:00"],
	["09:15", "09:15:00"],
	[null, null],
] as const;

test("a suggested invoice payment stores its optional time", async () => {
	await post("/credit-cards/card/purchases", {
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-12-10",
		totalAmount: 100,
	});
	const response = await app.handle(new Request("http://localhost/credit-cards/payment-suggestions"));
	const [suggestion] = (await response.json()) as { statementId: string }[];
	for (const [time, stored] of cases) {
		const attemptId = crypto.randomUUID();
		await post("/credit-cards/card/payment-suggestions/confirm", {
			amount: 10,
			attemptId,
			date: "2026-12-28",
			financialAccountId: "payer",
			statementId: suggestion!.statementId,
			time,
		});
		expect(await storedTime(`id='${attemptId}'`)).toBe(stored);
	}
});

test("a loan advance stores its optional time on the receipt and the expense", async () => {
	for (const [time, stored] of cases) {
		const book = await withRawTransaction(() =>
			insertLoanBook("owner", "bank", {
				amortization: "PRICE",
				charges: [],
				currency: "BRL",
				discount: "PRESENT_VALUE",
				firstDueDate: "2027-01-10",
				graceInterest: "PAY",
				graceMonths: 0,
				lateFinePercent: 0,
				lateMonthlyPercent: 0,
				principalAmount: 1000,
				rate: { fixedPeriod: "MONTHLY", fixedRate: 2 },
				startDate: "2026-12-10",
				totalInstallments: 12,
			}),
		);
		const simulation = await post(`/loans/${book.loanId}/simulate`, {
			count: 1,
			date: "2026-12-24",
			mode: "FRONT",
			quotedAmount: 90,
		});
		const next = await post(`/loans/${book.loanId}/execute`, {
			booking: { accountAmount: null, accountId: "payer", id: crypto.randomUUID(), time },
			simulation,
		});
		const receipt = next.receipts.at(-1);
		expect(receipt.time).toBe(stored?.slice(0, 5) ?? null);
		expect(await storedTime(`id='${receipt.transactionId}'`)).toBe(stored);
	}
});
