import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	createLoanContract,
	type LoanContractBook,
	type LoanContractTerms,
	restructureLoanContract,
} from "@zaimu/finance/loan-contract";
import { Client } from "pg";
import { ownView, type ViewContext } from "~/modules/auth/view-context";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { listTransactionsPage } from "../application/list-transactions-page";

const url = requireFixtureUrl("DATABASE_URL");
const owner = "lpt-owner",
	viewer = "lpt-viewer";
const file = (path: string) => Bun.file(new URL(path, import.meta.url));
const terms: LoanContractTerms = {
	amortization: "PRICE",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2026-02-10",
	graceInterest: "PAY",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 90,
	rate: { fixedRate: 0 },
	startDate: "2026-01-10",
	totalInstallments: 3,
};
const insertLoan = (book: LoanContractBook, storeName: string | null) =>
	queryRaw(
		`INSERT INTO "Loan" ("id","userId","lender","storeName","description","time","principalAmount","interestRate","totalInstallments","installmentAmount","dueDay","startDate","firstDueDate","contractBook")
		 VALUES ($1,$2,'Shopee',$3,'Fone','14:30',90,0,3,30,10,$4::date,'2026-02-10',$5::json)`,
		[book.loanId, owner, storeName, book.versions[0]!.terms.startDate, JSON.stringify(book)],
	);
type Item = Record<string, unknown> & { id: string };
const list = async (
	input: Parameters<typeof listTransactionsPage>[1] = {},
	view: ViewContext = ownView(owner),
) => {
	const page = await listTransactionsPage(
		view.actorId,
		{ endDate: "2026-01-31", startDate: "2026-01-01", ...input },
		view,
	);
	return { ...page, items: page.days.flatMap(day => day.transactions) as unknown as Item[] };
};
const ids = async (...args: Parameters<typeof list>) => (await list(...args)).items.map(item => item.id);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(
		client,
		await file("../../../../../packages/sql/out/prisma/contract.json").json(),
	);
	for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
		await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
	// The baseline migration (not the contract) creates the credit functions and views the list reads.
	const baseline = await file(
		"../../../../../packages/sql/migrations/app/20261103T0015_native_format_baseline/custom-objects.ts",
	).text();
	for (const [, statement] of baseline.matchAll(
		/`(CREATE (?:OR REPLACE FUNCTION public\.(?!zaimu_|cuid2)\w+|VIEW public\."(?!CreditEntry"|CreditConsumption")\w+" AS)[\s\S]*?)`,\n\t\t"/g,
	))
		await client.query(statement!);
	for (const path of [
		"../../../../../packages/sql/migrations/app/20261217T1421_drop_credit_purchase_fee_columns/credit-views.sql",
		"../../../../../packages/sql/scripts/account-transfer-guards.sql",
		"../../../../../packages/sql/scripts/data-sharing.sql",
	])
		await client.query(await file(path).text());
	await client.end();
	for (const id of [owner, viewer])
		await queryRaw(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
			[id, `${id}@example.test`],
		);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('lpt-account',$1,'Conta','CHECKING')`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId") VALUES ('lpt-expense',$1,5,'2026-01-05','EXPENSE','lpt-account')`,
		[owner],
	);
	const { source, successor } = restructureLoanContract(createLoanContract("lpt-store", null, terms), {
		expectedRevision: createLoanContract("lpt-store", null, terms).revision,
		institutionId: "lpt-institution",
		kind: "RENEGOTIATE",
		receiptId: "lpt-receipt",
		settlementAmount: 80,
		successorId: "lpt-successor",
		terms: { ...terms, firstDueDate: "2026-02-20", principalAmount: 80, startDate: "2026-01-20" },
	});
	await insertLoan(source, "Shopee");
	await insertLoan(successor, "Shopee");
	await insertLoan(createLoanContract("lpt-bank", null, terms), null);
	await insertLoan(
		{ ...createLoanContract("lpt-disbursed", null, terms), disbursementTransactionId: "lpt-expense" },
		"Shopee",
	);
	await queryRaw(
		`INSERT INTO "TagAssignment" ("id","userId","entityType","entityId","tag") VALUES ('lpt-tag',$1,'LOAN','lpt-store','eletrônicos')`,
		[owner],
	);
}, 60_000);
afterAll(() => closeDatabase());

describe("store credit purchases in the transactions list", () => {
	test("lists the purchase once, by the contracted total, even after it is settled or renegotiated", async () => {
		const { items } = await list();
		expect(items.map(item => item.id)).toEqual(["lpt-store", "lpt-expense"]);
		expect(items[0]).toMatchObject({
			access: "OWNER",
			description: "Fone",
			installments: 3,
			source: "LOAN",
			storeName: "Shopee",
			tags: ["eletrônicos"],
			type: "EXPENSE",
		});
		expect(Number(items[0]?.amount)).toBe(90);
		expect(Number(items[0]?.installmentAmount)).toBe(30);
		expect(String(items[0]?.time)).toStartWith("14:30");
	});

	test("follows the source, type, tag, account, visibility and search filters", async () => {
		expect(await ids({ source: "LOAN" })).toEqual(["lpt-store"]);
		expect(await ids({ source: "CREDIT_CARD" })).toEqual([]);
		expect(await ids({ source: "FINANCIAL_ACCOUNT" })).toEqual(["lpt-expense"]);
		expect(await ids({ type: "INCOME" })).toEqual([]);
		expect(await ids({ type: "EXPENSE" })).toEqual(["lpt-store", "lpt-expense"]);
		expect(await ids({ tag: "eletrônicos" })).toEqual(["lpt-store"]);
		expect(await ids({ financialAccountId: "lpt-account" })).toEqual(["lpt-expense"]);
		expect(await ids({ visibility: "hidden" })).toEqual([]);
		expect(await ids({ search: "credito da loja" })).toEqual(["lpt-store"]);
		expect(await ids({ search: "90,00" })).toEqual(["lpt-store"]);
	});

	test("names who owes the purchase, also after the debt moved to the renegotiated contract", async () => {
		expect((await list({ source: "LOAN" })).items[0]).not.toHaveProperty("debtSplitSummary");
		await queryRaw(
			`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName") VALUES ('lpt-person',$1,'Duda','duda')`,
			[owner],
		);
		await queryRaw(
			`INSERT INTO "DebtEvent" ("id","debtPersonId","createdByUserId","kind","amount","effect") VALUES ('lpt-debt','lpt-person',$1,'LOAN',80,80)`,
			[owner],
		);
		for (const loanId of ["lpt-store", "lpt-successor"]) {
			await queryRaw(
				`UPDATE "Loan" SET "debtPersonId"=CASE WHEN "id"=$1 THEN 'lpt-person' END,"debtEventId"=NULL WHERE "id" IN ('lpt-store','lpt-successor')`,
				[loanId],
			);
			await queryRaw(`UPDATE "Loan" SET "debtEventId"='lpt-debt' WHERE "id"=$1`, [loanId]);
			const { items } = await list({ search: "divida duda" });
			expect(items.map(item => item.id)).toEqual(["lpt-store"]);
			expect(items[0]?.debtSplitSummary).toEqual({
				ownerAmount: 0,
				participants: [{ amount: 80, debtPersonName: "Duda" }],
			});
			expect((await list()).items[0]?.debtSplitSummary).toEqual(items[0]?.debtSplitSummary);
		}
	});

	test("paginates across sources", async () => {
		const first = await list({ limit: 1 });
		expect(first.items.map(item => item.id)).toEqual(["lpt-store"]);
		expect(await ids({ cursor: first.nextCursor!, limit: 1 })).toEqual(["lpt-expense"]);
	});

	test("reaches another person only through a share of the loan", async () => {
		const shared: ViewContext = {
			actorId: viewer,
			includeShared: true,
			key: `view:${owner}`,
			ownerIds: [viewer, owner],
		};
		expect(await ids({}, shared)).toEqual([]);
		await queryRaw(
			`INSERT INTO "DataShare" ("id","ownerId","recipientId","status") VALUES ('lpt-share',$1,$2,'ACCEPTED')`,
			[owner, viewer],
		);
		await queryRaw(
			`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","entityType","entityId") VALUES ('lpt-rule','lpt-share','ENTITY','VIEW','LOAN','lpt-store')`,
		);
		const { items } = await list({}, shared);
		expect(items.map(item => [item.id, item.access])).toEqual([["lpt-store", "VIEW"]]);
	});
});
