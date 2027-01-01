import { civilDays, shiftMonths } from "@zaimu/finance/financial-indicators";
import { bankDueDates, bankLoanSchedule, impliedLoanRate } from "@zaimu/finance/loan-bank";
import type { ContractInstallment, LoanContractTerms, LoanReceipt } from "@zaimu/finance/loan-contract";
import { roundMoney } from "@zaimu/finance/money";
import type { RemoteLoan, RemoteLoanPayment } from "./remote";

/** Bank and payroll take days to agree on a payment; until then a side that is missing it is only late. */
export const PAYMENT_LAG_DAYS = 35;
const MAX_INSTALLMENTS = 1200;

export const remainingInstallments = (loan: RemoteLoan) =>
	loan.totalInstallments === null || loan.paidInstallments === null
		? null
		: Math.max(0, loan.totalInstallments - loan.paidInstallments);

/** No balance and installments left, yet no settlement: ported, renegotiated or canceled, the bank does not say. */
export const isAbandoned = (loan: RemoteLoan) =>
	!loan.settledOn && loan.outstandingBalance === 0 && (remainingInstallments(loan) ?? 0) > 0;

/** More releases than installments the bank says are settled: at least one installment was paid in parts. */
export const hasPartialPayments = (loan: RemoteLoan) =>
	loan.paidInstallments !== null &&
	loan.payments.reduce((sum, payment) => sum + payment.installments, 0) > loan.paidInstallments;

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= Math.abs(b) * tolerance;
const daysApart = (a: string, b: string) => Math.abs(civilDays(a, b));
const paidTotal = (loan: RemoteLoan) => loan.payments.reduce((sum, payment) => sum + payment.amount, 0);

/** How far above the quoted installment the contract's own one may be and still be the same installment. */
const QUOTE_TOLERANCE = 0.01;

/**
 * Level installment by the contract itself: interest runs by day (30-day months) from the signature to one month
 * before the first due date, then by whole months. Null when the bank did not report enough to calculate it.
 */
export function contractedInstallment(loan: RemoteLoan): number | null {
	const { firstDueDate, monthlyRate, principal, startDate, totalInstallments } = loan;
	if (loan.amortization !== "PRICE" || loan.periodMonths !== 1) return null;
	if (!monthlyRate || !startDate || !firstDueDate || !totalInstallments) return null;
	const rate = monthlyRate / 100;
	const graceDays = civilDays(startDate, shiftMonths(firstDueDate, -1));
	const financed = principal * (1 + rate) ** (graceDays / 30);
	return roundMoney((financed * rate) / (1 - (1 + rate) ** -totalInstallments), loan.currency);
}

/**
 * Some banks quote the next installment slightly below the contract's. A debit alone proves nothing (it may carry
 * late charges): it only replaces the quote when the contract's principal, rate and dates give the same amount.
 */
function confirmedDebit(loan: RemoteLoan, quoted: number): number | null {
	const latest = loan.payments
		.filter(payment => payment.installments === 1)
		.toSorted((a, b) => a.date.localeCompare(b.date))
		.at(-1)?.amount;
	if (!latest || latest <= quoted + 0.02 || !near(latest, quoted, QUOTE_TOLERANCE)) return null;
	const contracted = contractedInstallment(loan);
	return contracted !== null && Math.abs(latest - contracted) < 0.015 ? latest : null;
}

/** Face value of an installment: the bank's, corrected by a debit the contract confirms, or the amount most payments of one installment had. */
export function installmentValue(loan: RemoteLoan): number | null {
	if (loan.installmentAmount) return confirmedDebit(loan, loan.installmentAmount) ?? loan.installmentAmount;
	const counts = new Map<number, number>();
	for (const payment of loan.payments)
		if (payment.installments === 1) counts.set(payment.amount, (counts.get(payment.amount) ?? 0) + 1);
	return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Regular dates only hold when they end where the bank says the contract ends. */
function dueDates(loan: RemoteLoan) {
	const { firstDueDate: first, lastDueDate: last, totalInstallments: total } = loan;
	if (!first || !total) return null;
	if (loan.periodMonths) {
		const dates = bankDueDates(first, total, loan.periodMonths);
		if (!last || daysApart(dates.at(-1)!, last) <= 20) return { dates, months: loan.periodMonths };
	}
	return last ? { dates: bankDueDates(first, total, null, last), months: null } : null;
}

function schedule(
	loan: RemoteLoan,
	principal: number,
	from: number,
	installment = installmentValue(loan),
): ContractInstallment[] | null {
	const due = dueDates(loan);
	if (!due) return null;
	const input = {
		amortization: loan.amortization,
		currency: loan.currency,
		dueDates: due.dates.slice(from),
		firstNumber: from + 1,
		monthlyRate: loan.monthlyRate,
		months: due.months ?? 1,
		principal,
	};
	return bankLoanSchedule({ ...input, installment }) ?? bankLoanSchedule({ ...input, installment: null });
}

/** A closed contract whose payments cover every installment needs no estimate: each payment is the installment. */
function paidSchedule(loan: RemoteLoan, dates: string[]): ContractInstallment[] | null {
	const covered = loan.payments.reduce((sum, payment) => sum + payment.installments, 0);
	const total = paidTotal(loan);
	if (!loan.settledOn || covered !== dates.length || total < loan.principal) return null;
	const faces = loan.payments.flatMap(payment => {
		const share = roundMoney(payment.amount / Math.max(1, payment.installments), loan.currency);
		return Array.from({ length: payment.installments }, (_, index) =>
			index === payment.installments - 1
				? roundMoney(payment.amount - share * (payment.installments - 1), loan.currency)
				: share,
		);
	});
	let balance = loan.principal;
	return faces.map((face, index) => {
		const principal =
			index === faces.length - 1
				? balance
				: Math.min(balance, roundMoney((loan.principal * face) / total, loan.currency));
		balance = roundMoney(balance - principal, loan.currency);
		return {
			balance,
			charges: 0,
			dueDate: dates[index]!,
			id: `1:${index + 1}`,
			interest: Math.max(0, roundMoney(face - principal, loan.currency)),
			number: index + 1,
			principal,
		};
	});
}

/** Contract to register for a bank loan; null when the bank did not report enough to build it. */
export function bankLoanContract(
	loan: RemoteLoan,
): { terms: LoanContractTerms; schedule: ContractInstallment[] } | null {
	const due = dueDates(loan);
	if (!due || !loan.startDate || !loan.firstDueDate || loan.firstDueDate < loan.startDate) return null;
	if (due.dates.length > MAX_INSTALLMENTS) return null;
	const rows =
		paidSchedule(loan, due.dates) ??
		schedule(loan, loan.principal, 0) ??
		(loan.settledOn
			? schedule(loan, loan.principal, 0, Math.max(paidTotal(loan), loan.principal) / due.dates.length)
			: null);
	if (!rows) return null;
	const face = installmentValue(loan);
	const implied = face === null ? null : impliedLoanRate(loan.principal, face, rows.length);
	const manual = due.months !== 1;
	return {
		schedule: rows,
		terms: {
			amortization: manual ? "MANUAL" : loan.amortization,
			charges: [],
			currency: loan.currency,
			discount: "PRESENT_VALUE",
			firstDueDate: loan.firstDueDate,
			graceInterest: "PAY",
			graceMonths: 0,
			lateFinePercent: 0,
			lateMonthlyPercent: 0,
			...(!manual && loan.amortization === "PRICE" && face !== null && { nominalInstallment: face }),
			...(manual && {
				manualSchedule: rows.map(({ charges, dueDate, interest, principal }) => ({
					charges,
					dueDate,
					interest,
					principal,
				})),
			}),
			principalAmount: loan.principal,
			rate: {
				fixedPeriod: "MONTHLY",
				fixedRate: loan.monthlyRate ?? Number(((implied ?? 0) * 100).toFixed(6)),
			},
			startDate: loan.startDate,
			totalInstallments: rows.length,
		},
	};
}

/** The bank's remaining installments when they differ from the local ones; null when both already agree. */
export function divergentSchedule(loan: RemoteLoan, local: ContractInstallment[]) {
	const remaining = remainingInstallments(loan);
	const balance = loan.outstandingBalance;
	if (!remaining || loan.settledOn || balance === 0) return null;
	const principal = local.reduce((sum, row) => sum + row.principal, 0);
	const face = loan.amortization === "SAC" ? null : installmentValue(loan);
	const first = local[0];
	const countSame = local.length === remaining;
	// Accrued interest moves the reported balance a little every day.
	const balanceSame = balance === null || Math.abs(principal - balance) <= Math.max(1, balance * 0.01);
	const faceOf = (row: ContractInstallment) => row.principal + row.interest + row.charges;
	const firstFace = first ? faceOf(first) : 0;
	// A partially paid installment stays open with less than its face while the bank still reports the full one.
	// When the next one is just as low, the whole schedule has the wrong installment instead.
	const partialFirst =
		countSame &&
		balanceSame &&
		face !== null &&
		firstFace > 0 &&
		firstFace < Math.min(face, local[1] ? faceOf(local[1]) : face) - 0.02;
	const same =
		countSame && balanceSame && (face === null || Math.abs(firstFace - face) <= 0.02 || partialFirst);
	return same ? null : schedule(loan, balance ?? principal, loan.totalInstallments! - remaining);
}

export interface LocalLoan {
	id: string;
	institutionId: string | null;
	lender: string;
	currency: string;
	principal: number;
	startDate: string;
	totalInstallments: number;
}
export interface LenderIdentity {
	institutionId: string | null;
	name: string;
	/** Registered institution's name, which may differ from the connection's bank name. */
	institutionName?: string | null;
}
const lenderName = (value: string) =>
	value
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

/** `exact` is the same contract; `similar` could be, and is never decided without the user. */
export function matchLocalLoans(loan: RemoteLoan, lender: LenderIdentity, locals: LocalLoan[]) {
	const exact: LocalLoan[] = [];
	const similar: LocalLoan[] = [];
	const lenderNames = [lender.name, lender.institutionName ?? ""].map(lenderName).filter(Boolean);
	for (const local of locals) {
		const sameLender =
			(lender.institutionId !== null && local.institutionId === lender.institutionId) ||
			lenderNames.includes(lenderName(local.lender));
		if (!sameLender || local.currency !== loan.currency || !loan.startDate) continue;
		const apart = daysApart(local.startDate, loan.startDate);
		if (
			local.totalInstallments === loan.totalInstallments &&
			apart <= 5 &&
			near(local.principal, loan.principal, 0.01)
		)
			exact.push(local);
		else if (apart <= 45 && near(local.principal, loan.principal, 0.05)) similar.push(local);
	}
	return { exact, similar };
}

/**
 * Pairs bank payments (oldest first) with receipts already in the contract, each receipt at most once. A payroll
 * payment is booked on the salary's day, up to a month before the bank acknowledges it; the others are close.
 */
export function matchReceipts(payments: RemoteLoanPayment[], receipts: LoanReceipt[], payroll: boolean) {
	const free = new Set(receipts.toSorted((a, b) => a.date.localeCompare(b.date)));
	const pairs = new Map<string, string>();
	for (const payment of payments) {
		const candidates = [...free].filter(receipt => {
			const days = civilDays(receipt.date, payment.date);
			return (
				(payroll ? days >= -5 && days <= 31 : Math.abs(days) <= 15) &&
				Math.abs(receipt.amount - payment.amount) <= Math.max(0.05, payment.amount * 0.02)
			);
		});
		const best = payroll
			? candidates[0]
			: candidates.toSorted(
					(a, b) => daysApart(a.date, payment.date) - daysApart(b.date, payment.date),
				)[0];
		if (!best) continue;
		free.delete(best);
		pairs.set(payment.id, best.id);
	}
	return pairs;
}

/**
 * Contract that most likely replaced a closed one: signed after its last payment, for what was still owed.
 * Usually it also keeps the number of installments that were left.
 */
export function suggestSuccessor<T extends { loan: RemoteLoan }>(closed: RemoteLoan, others: T[]): T | null {
	const { startDate } = closed;
	const remaining = remainingInstallments(closed);
	if (!startDate) return null;
	const paidCount = closed.settledOn
		? closed.payments.reduce((sum, payment) => sum + payment.installments, 0)
		: (closed.paidInstallments ?? 0);
	const owed =
		schedule(closed, closed.principal, 0)
			?.slice(paidCount)
			.reduce((sum, row) => sum + row.principal, 0) ?? closed.principal;
	if (owed <= 0) return null;
	const lastEvent = [startDate, ...closed.payments.map(payment => payment.date)].toSorted().at(-1)!;
	const left = closed.settledOn ? (closed.totalInstallments ?? 0) - paidCount : remaining;
	const [best] = others
		.filter(
			({ loan }) =>
				loan.identity !== closed.identity &&
				loan.kind === closed.kind &&
				loan.payroll === closed.payroll &&
				loan.currency === closed.currency &&
				loan.startDate !== null &&
				loan.startDate >= startDate &&
				Math.abs(civilDays(lastEvent, loan.startDate)) <= 60 &&
				near(loan.principal, owed, 0.1) &&
				// Of two contracts signed on the same day, the one that is still alive replaced the other.
				(loan.startDate > startDate || !isAbandoned(loan)),
		)
		.map(other => ({
			other,
			score:
				Math.abs(other.loan.principal - owed) / owed +
				(other.loan.totalInstallments === left ? 0 : 0.1),
		}))
		.toSorted((a, b) => a.score - b.score);
	return best?.other ?? null;
}
