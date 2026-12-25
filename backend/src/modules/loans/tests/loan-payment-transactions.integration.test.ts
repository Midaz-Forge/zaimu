import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type LoanContractTerms, recordLoanPayment, reverseLoanReceipt } from "@zaimu/finance/loan-contract";
import { Client } from "pg";
import { closeDatabase, db, executeStatement, queryRaw, withRawTransaction } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { insertLoanBook, loadLoanBook, saveLoanBook } from "../application/loan-contracts";
import {
	assertNotLoanPayment,
	createPaymentRowTransactions,
	createReceiptTransactions,
} from "../application/loan-payment-transactions";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const migration = readFileSync(
	new URL(
		"../../../../../packages/sql/migrations/app/20261225T0652_list_loan_payments/payments.sql",
		import.meta.url,
	),
	"utf8",
);
const terms: LoanContractTerms = {
	amortization: "SAC",
	charges: [],
	currency: "BRL",
	discount: "PRESENT_VALUE",
	firstDueDate: "2026-02-01",
	graceInterest: "PAY",
	graceMonths: 0,
	lateFinePercent: 0,
	lateMonthlyPercent: 0,
	principalAmount: 1000,
	rate: { fixedRate: 1 },
	startDate: "2026-01-01",
	totalInstallments: 10,
};
/** A loan whose payments debit the account without any transaction, as older data does. */
const paidLoan = (ids: string[]) =>
	withRawTransaction(async () => {
		const { loanId } = await insertLoanBook("owner", "bank", terms);
		let book = await loadLoanBook("owner", loanId, true);
		for (const id of ids)
			book = recordLoanPayment(book, {
				accountAmount: 110,
				accountCurrency: "BRL",
				accountId: "account",
				amount: 110,
				date: "2026-02-01",
				expectedRevision: book.revision,
				id,
				time: "10:30",
			});
		await saveLoanBook("owner", book);
		return loanId;
	});
const listed = (loanId: string) =>
	queryRaw<{ amount: string; description: string; isHidden: boolean; receipt: string; time: string }>(
		`SELECT t."amount"::float::text AS "amount",t."description",t."isHidden",t."time"::text AS "time",p."id" AS "receipt"
 FROM "LoanPayment" p JOIN "Transaction" t ON t."id"=p."transactionId" WHERE p."loanId"=$1 ORDER BY p."id"`,
		[loanId],
	);
const expense = (receipt: string) => ({
	amount: "110",
	description: "Pagamento de empréstimo - Bank",
	isHidden: false,
	receipt,
	time: "10:30:00",
});

describe("loan payments as account transactions", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
		} finally {
			await client.end();
		}
		await executeStatement(
			db.sql.public.user
				.insert([{ email: "loan-tx@test.invalid", id: "owner", name: "Owner", role: "USER" }])
				.build(),
		);
		await executeStatement(
			db.sql.public.FinancialInstitution.insert([
				{
					currency: "BRL",
					id: "bank",
					name: "Bank",
					normalizedName: "bank",
					operatingCountryCodes: ["BR"],
					status: "APPROVED",
					updatedAt: new Date(),
				},
			]).build(),
		);
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","type","updatedAt") VALUES ('account','owner','CHECKING',now())`,
		);
	});
	afterAll(() => closeDatabase());

	test("a contract arriving with payments gets one visible expense per standing receipt", async () => {
		const loanId = await paidLoan(["upload-1"]);
		await withRawTransaction(async () => {
			const book = await loadLoanBook("owner", loanId, true);
			await createReceiptTransactions("owner", book, "Bank");
			await createReceiptTransactions("owner", book, "Bank");
			await saveLoanBook("owner", book);
		});
		expect(await listed(loanId)).toEqual([expense("upload-1")]);
		const [linked] = await queryRaw<{ transactionId: string }>(
			`SELECT "transactionId" FROM "LoanPayment" WHERE "id"='upload-1'`,
		);
		await expect(assertNotLoanPayment(linked!.transactionId)).rejects.toThrow("estorne");
		await expect(assertNotLoanPayment("unrelated")).resolves.toBeUndefined();
	});

	test("a ledger-only payment row gets its expense once", async () => {
		const loanId = await paidLoan(["row-1"]);
		await withRawTransaction(async () => {
			await createPaymentRowTransactions("owner", ["row-1"]);
			await createPaymentRowTransactions("owner", ["row-1"]);
		});
		const rows = await listed(loanId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ amount: "110", isHidden: false, receipt: "row-1" });
	});

	test("the migration lists old payments, keeping reversed ones out", async () => {
		const loanId = await paidLoan(["old-1", "old-2"]);
		await withRawTransaction(async () => {
			const book = await loadLoanBook("owner", loanId, true);
			await saveLoanBook(
				"owner",
				reverseLoanReceipt(book, "old-2", "reversal", "2026-02-02", book.revision),
			);
		});
		await queryRaw(migration);
		await queryRaw(migration);
		expect(await listed(loanId)).toEqual([expense("old-1")]);
		const book = await loadLoanBook("owner", loanId);
		expect(book.receipts.map(receipt => [receipt.id, !!receipt.transactionId])).toEqual([
			["old-1", true],
			["old-2", false],
			["reversal", false],
		]);
	});
});
