import type { LoanContractBook } from "@zaimu/finance/loan-contract";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { userFinancialTime } from "~/shared/application/financial-date";
import { HttpException } from "~/shared/errors";
import { db, executeStatement, queryRaw } from "~/shared/infra/sql";
import { loadLoanBook, saveLoanBook } from "./loan-contracts";

interface PaymentTransactionInput {
	userId: string;
	accountId: string;
	/** Debited amount, in the account's currency. */
	amount: number;
	currency: string;
	date: string;
	time?: string | null;
	lender: string;
}

/** Cash movement of a loan payment: an EXPENSE listed with every other movement. */
export async function createLoanPaymentTransaction(input: PaymentTransactionInput) {
	const id = crypto.randomUUID();
	await executeStatement(
		db.sql.public.Transaction.insert([
			{
				amount: String(input.amount),
				bookingCurrency: input.currency,
				currency: input.currency,
				date: input.date,
				description: `Pagamento de empréstimo - ${input.lender}`,
				id,
				originFinancialAccountId: input.accountId,
				time: input.time ?? null,
				type: "EXPENSE",
				updatedAt: new Date(),
				userId: input.userId,
			},
		]).build(),
	);
	await enqueueAccountYieldRecalculation(
		input.accountId,
		new Date(`${input.date}T12:00:00`),
		`transaction:${id}`,
	);
	return id;
}

/**
 * Gives a transaction to every standing receipt of `receiptIds` that debits an account without one,
 * for contracts that arrive with payments already made. The caller saves the book.
 */
export async function createReceiptTransactions(
	userId: string,
	book: LoanContractBook,
	lender: string,
	receiptIds: ReadonlySet<string> = new Set(book.receipts.map(receipt => receipt.id)),
) {
	const reversed = new Set(book.receipts.map(receipt => receipt.reversesId));
	for (const receipt of book.receipts) {
		const { accountAmount, accountCurrency, accountId } = receipt;
		if (!receiptIds.has(receipt.id) || receipt.transactionId || reversed.has(receipt.id)) continue;
		if (!accountId || !accountCurrency || !accountAmount || accountAmount <= 0) continue;
		receipt.transactionId = await createLoanPaymentTransaction({
			accountId,
			amount: accountAmount,
			currency: accountCurrency,
			date: receipt.date,
			lender,
			time: receipt.time,
			userId,
		});
	}
}

/** Same as `createReceiptTransactions`, for loans that still keep payments only as ledger rows. */
export async function createPaymentRowTransactions(userId: string, paymentIds: readonly string[]) {
	const rows = await queryRaw<{
		amount: string;
		currency: string;
		date: string;
		financialAccountId: string;
		id: string;
		lender: string;
	}>(
		`SELECT payment."id",payment."financialAccountId",payment."paidDate"::text AS "date",loan."lender",
 COALESCE(payment."accountAmount",payment."totalPaid")::text AS "amount",
 COALESCE(payment."accountCurrency",payment."currency") AS "currency"
 FROM "LoanPayment" payment JOIN "Loan" loan ON loan."id"=payment."loanId"
 WHERE payment."id"=ANY($1::text[]) AND loan."userId"=$2 AND payment."transactionId" IS NULL
 AND payment."paidDate" IS NOT NULL AND payment."financialAccountId" IS NOT NULL
 AND COALESCE(payment."accountAmount",payment."totalPaid")>0
 ORDER BY payment."installmentNumber"`,
		[paymentIds, userId],
	);
	if (!rows.length) return;
	const time = await userFinancialTime(userId);
	for (const row of rows) {
		const transactionId = await createLoanPaymentTransaction({
			accountId: row.financialAccountId,
			amount: Number(row.amount),
			currency: row.currency,
			date: row.date.slice(0, 10),
			lender: row.lender,
			time,
			userId,
		});
		await queryRaw('UPDATE "LoanPayment" SET "transactionId"=$1 WHERE "id"=$2', [transactionId, row.id]);
	}
}

/** Deleting a payment's expense would leave the account debited by an unlisted payment. */
export async function assertNotLoanPayment(transactionId: string) {
	const [linked] = await queryRaw('SELECT 1 FROM "LoanPayment" WHERE "transactionId"=$1 LIMIT 1', [
		transactionId,
	]);
	if (linked)
		throw new HttpException("Este lançamento paga um empréstimo: estorne o pagamento no contrato", 409);
}

/** The newest receipt is the one just produced by a payment/advance operation. */
export function attachTransactionToLatestReceipt(book: LoanContractBook, transactionId: string) {
	const receipt = book.receipts.at(-1);
	if (receipt) receipt.transactionId = transactionId;
}

export async function deleteLoanPaymentTransaction(userId: string, transactionId: string) {
	const [row] = await queryRaw<{ originFinancialAccountId: string | null; date: Date }>(
		'DELETE FROM "Transaction" WHERE "id"=$1 AND "userId"=$2 RETURNING "originFinancialAccountId","date"',
		[transactionId, userId],
	);
	if (row?.originFinancialAccountId)
		await enqueueAccountYieldRecalculation(
			row.originFinancialAccountId,
			new Date(row.date),
			`transaction:${transactionId}`,
		);
}

/**
 * Payroll deductions stay bound to the salary transaction that triggered them: when that
 * transaction moves to another day, the payment receipt and its expense move with it.
 */
export async function followSourceTransactionDate(userId: string, sourceTransactionId: string, date: string) {
	const loans = await queryRaw<{ id: string }>(
		`SELECT "id" FROM "Loan" WHERE "userId"=$1 AND "contractBook" IS NOT NULL AND "contractBook"::jsonb @> $2::jsonb`,
		[userId, JSON.stringify({ receipts: [{ sourceTransactionId }] })],
	);
	for (const { id } of loans) {
		const book = await loadLoanBook(userId, id, true);
		const reversed = new Set(
			book.receipts.filter(row => row.kind === "REVERSAL").map(row => row.reversesId),
		);
		let changed = false;
		for (const receipt of book.receipts) {
			if (
				receipt.sourceTransactionId !== sourceTransactionId ||
				receipt.kind === "REVERSAL" ||
				reversed.has(receipt.id) ||
				receipt.date === date
			)
				continue;
			const index = book.versions.findIndex(
				version => version.receiptId === receipt.id && version.reason !== "REVERSAL",
			);
			const previous = book.versions[index - 1];
			if (index < 0 || (previous && date < previous.effectiveDate)) continue;
			const from = receipt.date < date ? receipt.date : date;
			receipt.date = date;
			book.versions[index]!.effectiveDate = date;
			if (receipt.transactionId)
				await queryRaw(
					'UPDATE "Transaction" SET "date"=$1::date,"updatedAt"=now() WHERE "id"=$2 AND "userId"=$3',
					[date, receipt.transactionId, userId],
				);
			if (receipt.accountId)
				await enqueueAccountYieldRecalculation(
					receipt.accountId,
					new Date(`${from}T12:00:00`),
					`loan-follow:${receipt.id}:${date}`,
				);
			changed = true;
		}
		if (changed) await saveLoanBook(userId, book);
	}
}
