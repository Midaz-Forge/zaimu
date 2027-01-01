import {
	alignLoanSchedule,
	closeLoanContract,
	confirmReceiptDebit,
	linkLoanSuccessor,
	settleBankPayment,
} from "@zaimu/finance/loan-bank";
import { type LoanContractBook, outstandingLoanSchedule } from "@zaimu/finance/loan-contract";
import { institutionCardRules } from "~/modules/accounts/application/institution-card-rules";
import { insertLoanBook, loadLoanBook, saveLoanBook } from "~/modules/loans/application/loan-contracts";
import { setLoanRecurrence } from "~/modules/loans/application/loan-recurrence";
import { backfillLinkedLoan } from "~/modules/recurring/application/backfill-linked-loan";
import { userFinancialDate } from "~/shared/application/financial-date";
import { HttpException } from "~/shared/errors";
import type { CacheNamespace } from "~/shared/infra/cache";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import {
	bankLoanContract,
	divergentSchedule,
	hasPartialPayments,
	installmentValue,
	isAbandoned,
	type LenderIdentity,
	type LocalLoan,
	matchLocalLoans,
	matchReceipts,
	PAYMENT_LAG_DAYS,
} from "../domain/loan-reconciliation";
import type { RemoteLoan, RemoteLoanPayment } from "../domain/remote";
import { lockConfiguration } from "./configuration";

export type LoanState = "LINKED" | "PENDING" | "IGNORED";
/** Why a bank contract waits for the user. */
export type LoanReason = "RECURRENCE" | "ABANDONED" | "AMBIGUOUS" | "MISSING_DATA" | "INSTITUTION";
interface LedgerEntry {
	status: "MATCHED" | "PENDING" | "IGNORED";
	receiptId?: string;
}
/** What became of each payment the bank reported, by the bank's payment id. */
export type PaymentLedger = Record<string, LedgerEntry>;
export interface BankLoanRow extends Record<string, unknown> {
	id: string;
	connectionId: string | null;
	provider: string;
	identity: string;
	state: LoanState;
	reason: LoanReason | null;
	snapshot: RemoteLoan;
	payments: PaymentLedger;
	loanId: string | null;
}
export type LoanOutcome = "imported" | "linked" | "pending" | "updated" | "unchanged";

/** Everything a loan write may change in the caches of its owner and of whoever sees the loan. */
export const LOAN_NAMESPACES: CacheNamespace[] = [
	"loans:list",
	"loans:detail",
	"loans:history",
	"loans:installments",
	"transactions:list",
	"transactions:detail",
	"accounts:list",
	"accounts:detail",
	"accounts:yields",
	"dashboard",
	"debts:events",
	"debts:overview",
];

const columns = `"id","connectionId","provider","identity","state","reason","snapshot","payments","loanId"`;
export const selectBankLoans = (userId: string) =>
	queryRaw<BankLoanRow>(
		`SELECT ${columns} FROM "BankSyncLoan" WHERE "userId"=$1 ORDER BY "createdAt","id"`,
		[userId],
	);
/** Must run inside a transaction: the configuration lock serializes it with the runs of the same user. */
export async function lockBankLoan(userId: string, id: string) {
	await lockConfiguration(userId);
	const [row] = await queryRaw<BankLoanRow>(
		`SELECT ${columns} FROM "BankSyncLoan" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE`,
		[id, userId],
	);
	if (!row) throw new HttpException("Contrato bancário não encontrado", 404);
	return row;
}
async function store(
	row: BankLoanRow,
	change: Partial<Pick<BankLoanRow, "state" | "reason" | "loanId" | "payments">>,
) {
	Object.assign(row, change);
	await executeRaw(
		`UPDATE "BankSyncLoan" SET "state"=$2,"reason"=$3,"loanId"=$4,"payments"=$5::json,"updatedAt"=now() WHERE "id"=$1`,
		[row.id, row.state, row.reason, row.loanId, JSON.stringify(row.payments)],
	);
}

/** Bank contract's lender in Zaimu; reserved institutions await supervision and cannot hold a loan yet. */
export async function bankLender(userId: string, connectionId: string | null): Promise<LenderIdentity> {
	const [row] = await queryRaw<{
		bankName: string;
		institutionId: string | null;
		institutionName: string | null;
	}>(
		`SELECT c."bankName", i."id" AS "institutionId", i."name" AS "institutionName" FROM "BankSyncConnection" c
 LEFT JOIN "FinancialInstitutionProviderLink" l ON l."provider"=c."provider" AND l."externalId"=c."institutionId"
 LEFT JOIN "FinancialInstitution" i ON i."id"=l."institutionId" AND (i."status"='APPROVED' OR i."userId"=$2)
 WHERE c."id"=$1 AND c."userId"=$2`,
		[connectionId, userId],
	);
	return {
		institutionId: row?.institutionId ?? null,
		institutionName: row?.institutionName ?? null,
		name: row?.bankName ?? "",
	};
}
/** The user's contracts no bank contract is linked to, as they were signed. */
export async function unlinkedLoans(userId: string) {
	const rows = await queryRaw<{
		id: string;
		institutionId: string | null;
		lender: string;
		currency: string;
		principal: string;
		startDate: string;
		totalInstallments: number;
		recurrenceId: string | null;
		description: string | null;
		original: { principalAmount: number; startDate: string; totalInstallments: number } | null;
	}>(
		`SELECT l."id",l."institutionId",l."lender",l."currency",l."principalAmount"::text AS "principal",l."startDate"::text AS "startDate",
 l."totalInstallments",l."recurrenceId",l."description",l."contractBook"->'versions'->0->'terms' AS "original"
 FROM "Loan" l WHERE l."userId"=$1 AND NOT EXISTS (SELECT 1 FROM "BankSyncLoan" b WHERE b."loanId"=l."id") ORDER BY l."startDate",l."id"`,
		[userId],
	);
	return rows.map(({ original, ...row }) => ({
		...row,
		principal: original?.principalAmount ?? Number(row.principal),
		startDate: (original?.startDate ?? row.startDate).slice(0, 10),
		totalInstallments: original?.totalInstallments ?? row.totalInstallments,
	}));
}

const receiptId = (loanId: string, key: string) =>
	`bl${new Bun.CryptoHasher("sha256").update(`${loanId}|${key}`).digest("hex").slice(0, 32)}`;

interface AccountExpense extends Record<string, unknown> {
	id: string;
	accountId: string;
	amount: string;
	currency: string;
	date: string;
	description: string | null;
}
type PaymentSearch = Pick<RemoteLoanPayment, "amount" | "date"> & { key: string; currency: string };
/** Account expenses that could be each payment and that no loan claimed yet, closest first, by the payment's key. */
export async function paymentExpenses(
	userId: string,
	payments: PaymentSearch[],
	reach: { days: number; ratio: number },
) {
	const found = new Map<string, AccountExpense[]>(payments.map(payment => [payment.key, []]));
	if (!payments.length) return found;
	const rows = await queryRaw<AccountExpense & { key: string }>(
		`SELECT p."key",e.* FROM unnest($2::text[],$3::text[],$4::date[],$5::numeric[]) AS p("key","currency","date","amount")
 CROSS JOIN LATERAL (
  SELECT t."id",t."originFinancialAccountId" AS "accountId",t."amount"::text AS "amount",t."bookingCurrency" AS "currency",t."date"::text AS "date",t."description"
  FROM "Transaction" t WHERE t."userId"=$1 AND t."type"='EXPENSE' AND t."originFinancialAccountId" IS NOT NULL AND t."bookingCurrency"=p."currency"
  AND t."date" BETWEEN p."date"-$6::int AND p."date"+$6::int AND abs(t."amount"-p."amount")<=p."amount"*$7::numeric
  AND NOT EXISTS (SELECT 1 FROM "LoanPayment" l WHERE l."transactionId"=t."id")
  ORDER BY abs(t."date"-p."date"),t."id" LIMIT 20
 ) e`,
		[
			userId,
			payments.map(payment => payment.key),
			payments.map(payment => payment.currency),
			payments.map(payment => payment.date),
			payments.map(payment => payment.amount),
			reach.days,
			reach.ratio,
		],
	);
	for (const { key, ...expense } of rows) found.get(key)!.push(expense);
	return found;
}

const noAccount = { accountAmount: null, accountCurrency: null, accountId: null, transactionId: null };
const fromExpense = (expense: AccountExpense) => ({
	accountAmount: Number(expense.amount),
	accountCurrency: expense.currency,
	accountId: expense.accountId,
	transactionId: expense.id,
});

/** Receipts that still count: not a reversal, not reversed. */
const liveReceipts = (book: LoanContractBook) => {
	const reversed = new Set(book.receipts.filter(row => row.kind === "REVERSAL").map(row => row.reversesId));
	return book.receipts.filter(
		row => row.kind !== "REVERSAL" && row.kind !== "REFINANCE" && !reversed.has(row.id),
	);
};
const dayBefore = (date: string, days: number) =>
	new Date(Date.parse(`${date}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

/**
 * The bank's debit is the real cost of a payment. One booked for another amount (the salary recurrence pays the
 * expected installment) takes the bank's, and so does its expense, unless the account statement vouches for it.
 */
async function applyRealDebits(
	userId: string,
	book: LoanContractBook,
	remote: RemoteLoan,
	ledger: PaymentLedger,
) {
	// With split installments a release is not comparable to a receipt's whole installments.
	if (hasPartialPayments(remote)) return book;
	const receipts = new Map(liveReceipts(book).map(receipt => [receipt.id, receipt]));
	const matched = remote.payments.flatMap(payment => {
		const entry = ledger[payment.id];
		const receipt = entry?.status === "MATCHED" ? receipts.get(entry.receiptId!) : undefined;
		return receipt ? [{ payment, receipt }] : [];
	});
	const expenses = matched.flatMap(({ payment, receipt }) =>
		receipt.amount !== payment.amount &&
		receipt.transactionId &&
		receipt.accountCurrency === remote.currency
			? [{ amount: payment.amount, id: receipt.transactionId }]
			: [],
	);
	const corrected = new Set(
		expenses.length
			? (
					await queryRaw<{ id: string }>(
						`UPDATE "Transaction" t SET "amount"=real."amount","updatedAt"=now() FROM unnest($2::text[],$3::numeric[]) AS real("id","amount")
 WHERE t."id"=real."id" AND t."userId"=$1
 AND NOT EXISTS (SELECT 1 FROM "TransactionExternalReference" r WHERE r."transactionId"=t."id")
 AND NOT EXISTS (SELECT 1 FROM "BankSyncRecord" r WHERE r."localId"=t."id" AND r."state"='APPLIED') RETURNING t."id"`,
						[
							userId,
							expenses.map(expense => expense.id),
							expenses.map(expense => expense.amount),
						],
					)
				).map(expense => expense.id)
			: [],
	);
	const installment = installmentValue(remote);
	let next = book;
	for (const { payment, receipt } of matched)
		next = confirmReceiptDebit(next, receipt.id, {
			accountAmount: corrected.has(receipt.transactionId ?? "")
				? payment.amount
				: receipt.accountAmount,
			amount: payment.amount,
			installment,
		});
	return next;
}

/**
 * Brings the linked contract to what the bank reports: books the payments it confirmed, then makes the
 * installments still due the bank's. Idempotent. Returns whether the contract changed.
 */
async function reconcile(userId: string, row: BankLoanRow, options: { historical?: boolean } = {}) {
	const remote = row.snapshot;
	const loanId = row.loanId!;
	const original = await loadLoanBook(userId, loanId, true);
	if (original.successorLoanId) return false;
	let book = original;
	const live = new Set(liveReceipts(book).map(receipt => receipt.id));
	const ledger: PaymentLedger = Object.fromEntries(
		Object.entries(row.payments).map(([id, entry]) => [
			id,
			// The user reversed it: the bank's copy must not bring it back.
			entry.status === "MATCHED" && !live.has(entry.receiptId!)
				? { status: "IGNORED" as const }
				: entry,
		]),
	);
	const open = remote.payments.filter(
		payment => !ledger[payment.id] || ledger[payment.id]!.status === "PENDING",
	);
	const claimed = new Set(Object.values(ledger).map(entry => entry.receiptId));
	const pairs = matchReceipts(
		open,
		liveReceipts(book).filter(receipt => !claimed.has(receipt.id)),
		remote.payroll,
	);
	const today = await userFinancialDate(userId);
	const recent = dayBefore(today, PAYMENT_LAG_DAYS);
	// A closed contract is history: its payments are facts even without a statement entry.
	const historical = options.historical || Boolean(remote.settledOn);
	let waiting = false;
	const spent = new Set<string>();
	const candidates = await paymentExpenses(
		userId,
		open
			.filter(payment => !pairs.has(payment.id))
			.map(payment => ({ ...payment, currency: remote.currency, key: payment.id })),
		{ days: 3, ratio: 0 },
	);
	for (const payment of open) {
		const matched = pairs.get(payment.id);
		if (matched) {
			ledger[payment.id] = { receiptId: matched, status: "MATCHED" };
			continue;
		}
		if (!outstandingLoanSchedule(book).length) {
			ledger[payment.id] = { status: "IGNORED" };
			continue;
		}
		const expenses = candidates.get(payment.id)!.filter(expense => !spent.has(expense.id));
		const expense = expenses.length === 1 ? expenses[0]! : null;
		if (!expense && !historical) {
			if (!remote.payroll) {
				ledger[payment.id] = { status: "PENDING" };
				continue;
			}
			// The salary that pays it may not have been posted yet; booking it now would pay it twice.
			if (payment.date > recent) {
				waiting = true;
				continue;
			}
		}
		if (expense) spent.add(expense.id);
		const id = receiptId(loanId, payment.id);
		book = settleBankPayment(book, {
			...(expense ? fromExpense(expense) : noAccount),
			allowPartial: hasPartialPayments(remote),
			amount: payment.amount,
			date: payment.date,
			id,
			installments: payment.installments,
		});
		ledger[payment.id] = { receiptId: id, status: "MATCHED" };
	}
	book = await applyRealDebits(userId, book, remote, ledger);
	if (remote.settledOn) {
		if (outstandingLoanSchedule(book).length)
			book = closeLoanContract(book, { date: remote.settledOn, id: receiptId(loanId, "close") });
	} else {
		const acknowledged = new Set(Object.values(ledger).map(entry => entry.receiptId));
		// While one side still misses a payment, the counts differ only because of it.
		const settled =
			!waiting &&
			Object.values(ledger).every(entry => entry.status !== "PENDING") &&
			!liveReceipts(book).some(receipt => receipt.date > recent && !acknowledged.has(receipt.id));
		const schedule = settled ? divergentSchedule(remote, outstandingLoanSchedule(book)) : null;
		if (schedule) book = alignLoanSchedule(book, schedule, today, installmentValue(remote));
	}
	await store(row, { payments: ledger, reason: null, state: "LINKED" });
	if (book === original) return false;
	await saveLoanBook(userId, book);
	return true;
}

async function createLoan(userId: string, row: BankLoanRow, institutionId: string) {
	const contract = bankLoanContract(row.snapshot);
	if (!contract) throw new HttpException("O banco não informou dados suficientes deste contrato", 422);
	const rules = await institutionCardRules(userId, institutionId);
	const book = await insertLoanBook(
		userId,
		institutionId,
		{ ...contract.terms, ...(rules.loan ?? {}) },
		row.snapshot.name.slice(0, 500),
	);
	// The bank's own installments, which its rate alone reproduces only approximately.
	book.versions[0]!.schedule = contract.schedule;
	await saveLoanBook(userId, book);
	await store(row, { loanId: book.loanId, payments: {} });
}

/** Decides what a contract without a local loan becomes. */
async function place(userId: string, row: BankLoanRow): Promise<LoanOutcome> {
	const remote = row.snapshot;
	const wait = async (reason: LoanReason): Promise<LoanOutcome> => {
		const fresh = row.reason !== reason || row.state !== "PENDING";
		await store(row, { reason, state: "PENDING" });
		return fresh ? "pending" : "unchanged";
	};
	if (isAbandoned(remote)) return wait("ABANDONED");
	const lender = await bankLender(userId, row.connectionId);
	const { exact, similar } = matchLocalLoans(remote, lender, await unlinkedLoans(userId));
	const [match] = exact;
	const payroll = remote.payroll && !remote.settledOn;
	if (exact.length === 1) {
		await store(row, { loanId: match!.id });
		// The contract is already this loan; only the salary recurrence still has to be chosen.
		if (payroll && !(match as LocalLoan & { recurrenceId: string | null }).recurrenceId)
			return wait("RECURRENCE");
		await reconcile(userId, row);
		return "linked";
	}
	if (payroll) return wait("RECURRENCE");
	if (exact.length || similar.length) return wait("AMBIGUOUS");
	if (!bankLoanContract(remote)) return wait("MISSING_DATA");
	if (!lender.institutionId) return wait("INSTITUTION");
	await createLoan(userId, row, lender.institutionId);
	await reconcile(userId, row);
	return "imported";
}

async function currentLoanRecurrence(userId: string, loanId: string) {
	const [loan] = await queryRaw<{ recurrenceId: string | null }>(
		'SELECT "recurrenceId" FROM "Loan" WHERE "id"=$1 AND "userId"=$2',
		[loanId, userId],
	);
	return loan?.recurrenceId ?? null;
}

/** A linked payroll contract whose loan still has no salary recurrence must not post payments yet. */
async function awaitingPayrollRecurrence(userId: string, row: BankLoanRow) {
	const loanId = row.loanId;
	if (row.state !== "PENDING" || row.reason !== "RECURRENCE" || !loanId) return false;
	const remote = row.snapshot;
	if (!remote.payroll || remote.settledOn) return false;
	return !(await currentLoanRecurrence(userId, loanId));
}

/** One contract read from the bank, in its own transaction. */
export async function processBankLoan(
	userId: string,
	connection: { id: string; provider: string },
	remote: RemoteLoan,
): Promise<LoanOutcome> {
	await lockConfiguration(userId);
	const [row] = await queryRaw<BankLoanRow>(
		`INSERT INTO "BankSyncLoan" ("id","userId","connectionId","provider","identity","state","snapshot") VALUES ($1,$2,$3,$4,$5,'PENDING',$6::json)
 ON CONFLICT ("userId","provider","identity") DO UPDATE SET "connectionId"=EXCLUDED."connectionId","snapshot"=EXCLUDED."snapshot","updatedAt"=now() RETURNING ${columns}`,
		[
			crypto.randomUUID(),
			userId,
			connection.id,
			connection.provider,
			remote.identity,
			JSON.stringify(remote),
		],
	);
	if (row!.state === "IGNORED") return "unchanged";
	// The user deleted the loan: importing it again would undo that.
	if (row!.state === "LINKED" && !row!.loanId) {
		await store(row!, { reason: null, state: "IGNORED" });
		return "unchanged";
	}
	if (row!.loanId) {
		if (await awaitingPayrollRecurrence(userId, row!)) return "unchanged";
		return (await reconcile(userId, row!)) ? "updated" : "unchanged";
	}
	return place(userId, row!);
}

export type LoanResolution =
	| { action: "IGNORE" }
	| { action: "REOPEN" }
	| {
			action: "IMPORT" | "PORTABILITY";
			/** Local loan this contract is; null registers a new one. */
			loanId?: string | null;
			institutionId?: string | null;
			recurrenceId?: string | null;
			/** Local loan that replaced this contract (portability). */
			successorLoanId?: string | null;
	  };

const domain = <Result>(operation: () => Result): Result => {
	try {
		return operation();
	} catch (error) {
		throw new HttpException((error as Error).message, 400);
	}
};

async function attach(
	userId: string,
	row: BankLoanRow,
	choice: Extract<LoanResolution, { action: "IMPORT" | "PORTABILITY" }>,
) {
	if (!choice.loanId) {
		const institutionId =
			(await bankLender(userId, row.connectionId)).institutionId ?? choice.institutionId;
		if (!institutionId) throw new HttpException("Selecione a instituição financeira", 400);
		return createLoan(userId, row, institutionId);
	}
	const local = (await unlinkedLoans(userId)).find(loan => loan.id === choice.loanId);
	if (!local)
		throw new HttpException("Empréstimo não encontrado ou já vinculado a um contrato do banco", 404);
	if (local.currency !== row.snapshot.currency)
		throw new HttpException("O empréstimo usa outra moeda", 400);
	await store(row, { loanId: local.id, payments: {} });
}

/** Payroll loans are paid by the salary: links it and posts the payments the bank already confirmed. */
async function attachRecurrence(userId: string, row: BankLoanRow, recurrenceId: string | null | undefined) {
	const loanId = row.loanId!;
	const [loan] = await queryRaw<{ recurrenceId: string | null }>(
		'SELECT "recurrenceId" FROM "Loan" WHERE "id"=$1 AND "userId"=$2',
		[loanId, userId],
	);
	if (!recurrenceId) {
		if (!loan?.recurrenceId)
			throw new HttpException("Selecione a recorrência de salário que paga este consignado", 400);
		return;
	}
	if (loan?.recurrenceId === recurrenceId) return;
	await setLoanRecurrence(userId, loanId, recurrenceId);
	if (liveReceipts(await loadLoanBook(userId, loanId)).length) return;
	const [recurrence] = await queryRaw<{ startDate: string }>(
		'SELECT "startDate"::text AS "startDate" FROM "Recurrence" WHERE "id"=$1 AND "userId"=$2',
		[recurrenceId, userId],
	);
	const { firstDueDate, payments } = row.snapshot;
	const notBefore = firstDueDate ? dayBefore(firstDueDate, 20) : undefined;
	const from = recurrence!.startDate.slice(0, 10);
	await backfillLinkedLoan(userId, loanId, {
		max: payments.filter(payment => payment.date >= from).length,
		notBefore,
	});
}

/** Must run inside a transaction. */
export async function resolveBankLoan(userId: string, id: string, choice: LoanResolution) {
	const row = await lockBankLoan(userId, id);
	if (choice.action === "IGNORE") {
		await store(row, { loanId: null, payments: {}, reason: null, state: "IGNORED" });
		return;
	}
	if (choice.action === "REOPEN") {
		if (row.state !== "IGNORED") throw new HttpException("Contrato não está ignorado", 409);
		await place(userId, row);
		return;
	}
	const abandoned = isAbandoned(row.snapshot);
	const portability = choice.action === "PORTABILITY";
	const pendingLink = row.state === "PENDING" && row.reason === "RECURRENCE";
	if (row.loanId && !portability && !pendingLink)
		throw new HttpException("Contrato já vinculado a um empréstimo", 409);
	if (pendingLink && choice.loanId && choice.loanId !== row.loanId)
		throw new HttpException("Contrato já vinculado a um empréstimo", 409);
	if (portability && !choice.successorLoanId)
		throw new HttpException("Selecione o empréstimo que substituiu este contrato", 400);
	if (portability && !abandoned && !row.snapshot.settledOn)
		throw new HttpException("O banco ainda informa este contrato como ativo", 409);
	if (portability && choice.loanId === choice.successorLoanId)
		throw new HttpException("Selecione outro empréstimo", 400);
	if (!row.loanId) await attach(userId, row, choice);
	// A closed payroll contract keeps only the bank's history: today's salary no longer pays it.
	if (row.snapshot.payroll && !abandoned && !row.snapshot.settledOn)
		await attachRecurrence(userId, row, choice.recurrenceId);
	await reconcile(userId, row, { historical: abandoned });
	if (!portability) return;
	const [first, second] = [row.loanId!, choice.successorLoanId!].toSorted();
	const books = new Map<string, LoanContractBook>();
	for (const loanId of [first!, second!]) books.set(loanId, await loadLoanBook(userId, loanId, true));
	const successor = books.get(choice.successorLoanId!)!;
	// Walks forward so the two contracts can never replace each other in a circle.
	for (let next = successor.successorLoanId; next;) {
		if (next === row.loanId) throw new HttpException("Estes contratos já estão encadeados", 409);
		next = (await loadLoanBook(userId, next)).successorLoanId;
	}
	const linked = domain(() =>
		linkLoanSuccessor(books.get(row.loanId!)!, successor, receiptId(row.loanId!, "ported")),
	);
	await saveLoanBook(userId, linked.source);
	await saveLoanBook(userId, linked.successor);
}

/** Answers a payment the bank confirmed and no statement entry explained. Must run inside a transaction. */
export async function resolveBankPayment(
	userId: string,
	id: string,
	paymentId: string,
	/** Account expense that paid it; null books the payment without touching any account. */
	transactionId: string | null,
) {
	const row = await lockBankLoan(userId, id);
	const payment = row.snapshot.payments.find(entry => entry.id === paymentId);
	if (!row.loanId || !payment || row.payments[paymentId]?.status !== "PENDING")
		throw new HttpException("Pagamento já resolvido ou não encontrado", 409);
	let account: ReturnType<typeof fromExpense> | typeof noAccount = noAccount;
	if (transactionId) {
		const [expense] = await queryRaw<AccountExpense>(
			`SELECT t."id",t."originFinancialAccountId" AS "accountId",t."amount"::text AS "amount",t."bookingCurrency" AS "currency",t."date"::text AS "date",t."description"
 FROM "Transaction" t WHERE t."id"=$1 AND t."userId"=$2 AND t."type"='EXPENSE' AND t."originFinancialAccountId" IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM "LoanPayment" p WHERE p."transactionId"=t."id") FOR UPDATE OF t`,
			[transactionId, userId],
		);
		if (!expense) throw new HttpException("Selecione uma saída de conta ainda não associada", 400);
		account = fromExpense(expense);
	}
	const book = await loadLoanBook(userId, row.loanId, true);
	const receipt = receiptId(row.loanId, paymentId);
	const next = domain(() =>
		settleBankPayment(book, {
			...account,
			allowPartial: hasPartialPayments(row.snapshot),
			amount: payment.amount,
			date: payment.date,
			id: receipt,
			installments: payment.installments,
		}),
	);
	await saveLoanBook(userId, next);
	await store(row, {
		payments: { ...row.payments, [paymentId]: { receiptId: receipt, status: "MATCHED" } },
	});
	await reconcile(userId, row);
}
