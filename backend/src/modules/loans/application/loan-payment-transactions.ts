import {
	activeLoanVersion,
	correctLoanReceiptAmount,
	type LoanContractBook,
	type LoanReceipt,
	removeLoanReceipt,
} from "@zaimu/finance/loan-contract";
import { roundMoney } from "@zaimu/finance/money";
import { requireEditableOwner } from "~/modules/auth/ownership";
import { getCurrencyRate } from "~/modules/currencies/infra/currency-exchange";
import {
	enqueueAccountYieldRecalculation,
	enqueueAccountYieldRecalculationBatch,
} from "~/modules/reference-rates/application/reference-rate-jobs";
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

/** Cash movements of loan payments: one EXPENSE each, listed with every other movement. */
async function createLoanPaymentTransactions(inputs: readonly PaymentTransactionInput[]) {
	if (!inputs.length) return [];
	const movements = inputs.map(input => ({ ...input, id: crypto.randomUUID() }));
	await executeStatement(
		db.sql.public.Transaction.insert(
			movements.map(movement => ({
				amount: String(movement.amount),
				bookingCurrency: movement.currency,
				currency: movement.currency,
				date: movement.date,
				description: `Pagamento de empréstimo - ${movement.lender}`,
				id: movement.id,
				originFinancialAccountId: movement.accountId,
				time: movement.time ?? null,
				type: "EXPENSE" as const,
				updatedAt: new Date(),
				userId: movement.userId,
			})),
		).build(),
	);
	await enqueueAccountYieldRecalculationBatch(
		movements.map(movement => ({
			accountId: movement.accountId,
			cause: `transaction:${movement.id}`,
			fromDate: new Date(`${movement.date}T12:00:00`),
		})),
	);
	return movements.map(movement => movement.id);
}

export async function createLoanPaymentTransaction(input: PaymentTransactionInput) {
	const [id] = await createLoanPaymentTransactions([input]);
	return id!;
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
	const pending = book.receipts.flatMap(receipt => {
		const { accountAmount, accountCurrency, accountId } = receipt;
		if (!receiptIds.has(receipt.id) || receipt.transactionId || reversed.has(receipt.id)) return [];
		if (!accountId || !accountCurrency || !accountAmount || accountAmount <= 0) return [];
		const input = {
			accountId,
			amount: accountAmount,
			currency: accountCurrency,
			date: receipt.date,
			lender,
			time: receipt.time,
			userId,
		};
		return [{ input, receipt }];
	});
	const ids = await createLoanPaymentTransactions(pending.map(entry => entry.input));
	for (const [index, { receipt }] of pending.entries()) receipt.transactionId = ids[index]!;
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
	const ids = await createLoanPaymentTransactions(
		rows.map(row => ({
			accountId: row.financialAccountId,
			amount: Number(row.amount),
			currency: row.currency,
			date: row.date.slice(0, 10),
			lender: row.lender,
			time,
			userId,
		})),
	);
	await queryRaw(
		`UPDATE "LoanPayment" payment SET "transactionId"=link."transactionId"
 FROM unnest($1::text[],$2::text[]) AS link("paymentId","transactionId") WHERE payment."id"=link."paymentId"`,
		[rows.map(row => row.id), ids],
	);
}

/** The newest receipt is the one just produced by a payment/advance operation. */
export function attachTransactionToLatestReceipt(book: LoanContractBook, transactionId: string) {
	const receipt = book.receipts.at(-1);
	if (receipt) receipt.transactionId = transactionId;
}

/** Whether a bank statement already vouches for the movement, whoever registered it first. */
export async function isBankConfirmed(transactionId: string) {
	const [confirmed] = await queryRaw(
		`SELECT 1 FROM "TransactionExternalReference" WHERE "transactionId"=$1
 UNION ALL SELECT 1 FROM "BankSyncRecord" WHERE "localId"=$1 AND "state"='APPLIED' LIMIT 1`,
		[transactionId],
	);
	return !!confirmed;
}

/** Undoes the newest payment of a contract. Must run inside a transaction. */
export async function removeLoanPayment(
	userId: string,
	loanId: string,
	receiptId: string,
	revision?: number,
) {
	const book = await loadLoanBook(userId, loanId, true);
	let next: LoanContractBook;
	try {
		next = removeLoanReceipt(book, receiptId, crypto.randomUUID(), revision ?? book.revision);
	} catch (error) {
		throw new HttpException((error as Error).message, 409);
	}
	await saveLoanBook(userId, next);
	return next;
}

/**
 * Deleting the expense of a payment deletes the payment: its installments are due again. The bank vouches for a
 * synced one, which therefore stays. Must run inside the transaction that deletes the expense.
 */
export async function deletePaymentOfTransaction(userId: string, transactionId: string, actorId: string) {
	const [payment] = await queryRaw<{ id: string; loanId: string; versioned: boolean }>(
		`SELECT payment."id",payment."loanId",loan."contractBook" IS NOT NULL AS "versioned"
 FROM "LoanPayment" payment JOIN "Loan" loan ON loan."id"=payment."loanId" WHERE payment."transactionId"=$1 LIMIT 1`,
		[transactionId],
	);
	if (!payment) return;
	if (await isBankConfirmed(transactionId))
		throw new HttpException(
			"Este pagamento de empréstimo está sincronizado com o banco e não pode ser excluído",
			409,
		);
	await requireEditableOwner("Loan", payment.loanId, actorId, "Empréstimo não encontrado");
	if (payment.versioned) {
		await removeLoanPayment(userId, payment.loanId, payment.id);
		return;
	}
	// Installments paid before contracts existed keep the payment on their own row.
	await queryRaw(
		`UPDATE "LoanPayment" SET "paidDate"=NULL,"financialAccountId"=NULL,"accountAmount"=NULL,"accountCurrency"=NULL,
 "isAdvanced"=false,"advanceType"=NULL,"transactionId"=NULL,"updatedAt"=now() WHERE "id"=$1`,
		[payment.id],
	);
}

/** Moves a receipt to another day; false when it would precede the operation before it. */
function moveReceipt(book: LoanContractBook, receipt: LoanReceipt, date: string) {
	const index = book.versions.findIndex(
		version => version.receiptId === receipt.id && version.reason !== "REVERSAL",
	);
	const previous = book.versions[index - 1];
	if (index < 0 || (previous && date < previous.effectiveDate)) return false;
	receipt.date = date;
	book.versions[index]!.effectiveDate = date;
	return true;
}

/**
 * The expense is the cash movement of the payment it is linked to: once it changes, the contract must tell the same
 * story. Also repairs receipts that diverged before. Run it in the transaction that saves the expense.
 */
export async function followPaymentTransaction(
	userId: string,
	transactionId: string,
	movement: {
		accountId: string | null;
		amount: number;
		currency: string;
		date: string;
		/** Whether the day changed: a bank payment may legitimately differ a few days from its expense. */
		moved: boolean;
		/** Omitted keeps the receipt's. */
		time?: string | null;
		type: string;
	},
) {
	const [linked] = await queryRaw<{ loanId: string }>(
		'SELECT "loanId" FROM "LoanPayment" WHERE "transactionId"=$1 LIMIT 1',
		[transactionId],
	);
	if (!linked) return;
	if (movement.type !== "EXPENSE" || !movement.accountId)
		throw new HttpException(
			"Este lançamento paga um empréstimo e precisa continuar sendo uma saída de conta",
			409,
		);
	let book = await loadLoanBook(userId, linked.loanId, true);
	const reversed = new Set(book.receipts.map(row => row.reversesId));
	const find = () =>
		book.receipts.find(
			row => row.transactionId === transactionId && row.kind !== "REVERSAL" && !reversed.has(row.id),
		);
	const receipt = find();
	if (!receipt) return;
	const loanCurrency = activeLoanVersion(book).terms.currency;
	const debited = roundMoney(movement.amount, movement.currency);
	const previous = receipt.accountAmount ?? receipt.amount;
	const sameCurrency = (receipt.accountCurrency ?? loanCurrency) === movement.currency;
	let changed = false;
	if (!sameCurrency || previous !== debited) {
		// The rate the payment was registered with still holds while the account currency is the same.
		const rate = sameCurrency
			? receipt.amount / previous
			: await getCurrencyRate(new Date(movement.date), movement.currency, loanCurrency);
		try {
			book = correctLoanReceiptAmount(book, receipt.id, {
				accountAmount: debited,
				amount: movement.currency === loanCurrency && !sameCurrency ? debited : debited * rate,
			});
		} catch (error) {
			throw new HttpException((error as Error).message, 409);
		}
		changed = true;
	}
	const current = find()!;
	if (current.accountId !== movement.accountId || current.accountCurrency !== movement.currency) {
		current.accountId = movement.accountId;
		current.accountCurrency = movement.currency;
		changed = true;
	}
	const time = movement.time?.slice(0, 5) ?? null;
	if (movement.time !== undefined && (current.time ?? null) !== time) {
		current.time = time;
		changed = true;
	}
	if (movement.moved && current.date !== movement.date && moveReceipt(book, current, movement.date))
		changed = true;
	if (changed) await saveLoanBook(userId, book);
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
			const from = receipt.date < date ? receipt.date : date;
			if (!moveReceipt(book, receipt, date)) continue;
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
