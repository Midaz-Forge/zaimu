import {
	civilDate,
	civilDays,
	composedRateFactor,
	type FinancialRateRule,
	shiftMonths,
} from "./financial-indicators";
import { fromMinorUnits, normalizeCurrency, roundMoney, toMinorUnits } from "./money";

export type LoanMethod = "PRICE" | "SAC" | "MANUAL";
/** How present-value quotes round: each installment or only the quoted total. */
export type QuoteRounding = "PER_INSTALLMENT" | "TOTAL";
export interface LoanCharge {
	name: string;
	amount: number;
	financed: boolean;
	recurring: boolean;
}
export interface LoanContractTerms {
	principalAmount: number;
	currency: string;
	startDate: string;
	firstDueDate: string;
	totalInstallments: number;
	amortization: LoanMethod;
	rate: FinancialRateRule;
	graceMonths: number;
	graceInterest: "PAY" | "CAPITALIZE";
	/** MONTHLY (default): whole-month periods. ACTUAL_30: interest accrues by the real days between due dates (days / 30). */
	dayCount?: "MONTHLY" | "ACTUAL_30";
	/** Due dates falling on a weekend move to the next Monday. */
	workingDueDate?: boolean;
	/** Level installment as the lender quotes it, before rounding to currency cents; displayed rounded. */
	nominalInstallment?: number;
	/** Rounding of present-value discounts; PER_INSTALLMENT when absent. */
	quoteRounding?: QuoteRounding;
	charges: LoanCharge[];
	lateFinePercent: number;
	lateMonthlyPercent: number;
	discount: "PRESENT_VALUE" | "NO_DISCOUNT";
	manualSchedule?: { dueDate: string; principal: number; interest: number; charges: number }[];
}
export interface ContractInstallment {
	id: string;
	number: number;
	dueDate: string;
	principal: number;
	interest: number;
	charges: number;
	balance: number;
}
export interface LoanAllocation {
	installmentId: string;
	principal: number;
	interest: number;
	charges: number;
	discount: number;
}
export interface LoanReceipt {
	id: string;
	date: string;
	/** Time of day the payment was made (HH:mm); absent or null when not informed. */
	time?: string | null;
	amount: number;
	accountId: string | null;
	accountCurrency: string | null;
	accountAmount: number | null;
	allocations: LoanAllocation[];
	kind: "PAYMENT" | "ADVANCE" | "PAYOFF" | "REVERSAL" | "REFINANCE";
	reversesId?: string;
	lateCharges: number;
	/** Transaction that carries the cash movement; the account is then debited by it, not by the receipt. */
	transactionId?: string | null;
	/** Income transaction (salary) this payment was deducted from; the payment follows its date. */
	sourceTransactionId?: string | null;
}
export interface LoanContractVersion {
	revision: number;
	effectiveDate: string;
	reason: "CREATE" | "EDIT" | "ADVANCE" | "RENEGOTIATE" | "PORTABILITY" | "REVERSAL";
	receiptId?: string;
	/** Installments settled before this version's terms, kept when a correction restates only what is due. */
	settledInstallments?: number;
	/** The contract conditions were edited in place on this version; the last payment cannot be deleted/corrected. */
	termsEdited?: boolean;
	terms: LoanContractTerms;
	schedule: ContractInstallment[];
}
export interface LoanContractBook {
	loanId: string;
	institutionId: string | null;
	revision: number;
	versions: LoanContractVersion[];
	receipts: LoanReceipt[];
	/** Financial transactions are explicit; legacy registration never creates a disbursement. */
	disbursementTransactionId?: string | null;
	predecessorLoanId?: string | null;
	successorLoanId?: string | null;
}
export type LoanReference = (rule: FinancialRateRule, from: string, through: string) => number | null;
export interface LoanSimulationInput {
	date: string;
	mode: "FRONT" | "BACK" | "SELECTED" | "REDUCE_TERM" | "REDUCE_PAYMENT" | "PAYOFF";
	count?: number;
	installmentIds?: string[];
	amount?: number;
	/** Contract currency. Explicit creditor quote can replace the estimated amount. */
	quotedAmount?: number;
}
export interface LoanSimulation {
	revision: number;
	input: LoanSimulationInput;
	currency: string;
	amount: number;
	discount: number;
	interestSaved: number;
	charges: number;
	allocations: LoanAllocation[];
	schedule: ContractInstallment[];
	beforeTotal: number;
	afterTotal: number;
	beforeMaturity: string;
	afterMaturity: string;
	/** How far the quoted amount falls below what the installments are worth; absent when it is plausible. */
	quoteShortfall?: number;
}
/** A lender's own quote may differ a little from the calculated one; beyond this it is likely a typo. */
const QUOTE_TOLERANCE = 0.05;
const positive = (value: number, zero = true) => {
	if (!Number.isFinite(value) || (zero ? value < 0 : value <= 0))
		throw new Error("Valor financeiro inválido");
};
export function validateLoanTerms(terms: LoanContractTerms): void {
	positive(terms.principalAmount, false);
	normalizeCurrency(terms.currency);
	civilDate(terms.startDate);
	civilDate(terms.firstDueDate);
	if (terms.firstDueDate < terms.startDate) throw new Error("Primeiro vencimento anterior ao contrato");
	if (
		!Number.isSafeInteger(terms.totalInstallments) ||
		terms.totalInstallments < 1 ||
		terms.totalInstallments > 1200
	)
		throw new Error("Número de parcelas inválido");
	if (
		!Number.isSafeInteger(terms.graceMonths) ||
		terms.graceMonths < 0 ||
		terms.graceMonths >= terms.totalInstallments
	)
		throw new Error("Carência inválida");
	if (!["PRICE", "SAC", "MANUAL"].includes(terms.amortization)) throw new Error("Amortização inválida");
	if (terms.nominalInstallment !== undefined) positive(terms.nominalInstallment, false);
	if (terms.quoteRounding && !["PER_INSTALLMENT", "TOTAL"].includes(terms.quoteRounding))
		throw new Error("Arredondamento da antecipação inválido");
	positive(terms.lateFinePercent);
	positive(terms.lateMonthlyPercent);
	if (terms.rate.indicator && (!Number.isFinite(terms.rate.percentage) || terms.rate.percentage! < 0))
		throw new Error("Percentual do indicador inválido");
	positive(terms.rate.fixedRate ?? 0);
	if (
		terms.rate.lagMonths != null &&
		(!Number.isInteger(terms.rate.lagMonths) || terms.rate.lagMonths < 0 || terms.rate.lagMonths > 24)
	)
		throw new Error("Defasagem inválida");
	for (const charge of terms.charges) {
		positive(charge.amount);
		if (!charge.name.trim() || (charge.financed && charge.recurring)) throw new Error("Encargo inválido");
	}
	if (terms.amortization === "MANUAL") {
		const rows = terms.manualSchedule;
		if (!rows?.length || rows.length !== terms.totalInstallments || terms.graceMonths)
			throw new Error("Cronograma manual inválido");
		let previous = terms.startDate;
		for (const row of rows) {
			civilDate(row.dueDate);
			if (row.dueDate < previous) throw new Error("Cronograma fora de ordem");
			previous = row.dueDate;
			positive(row.principal);
			positive(row.interest);
			positive(row.charges);
		}
		const financed = terms.charges
			.filter(row => row.financed)
			.reduce((sum, row) => sum + row.amount, terms.principalAmount);
		if (
			toMinorUnits(
				rows.reduce((sum, row) => sum + row.principal, 0),
				terms.currency,
			) !== toMinorUnits(financed, terms.currency)
		)
			throw new Error("Principal do cronograma diverge do valor financiado");
	}
}
export function monthlyLoanRate(
	terms: LoanContractTerms,
	from: string,
	through: string,
	reference?: LoanReference,
	/** Fraction of a month the period spans; the first period is pro rata when the contract does not start exactly one month before. */
	months = 1,
): number {
	const quoted = terms.rate.indicator ? (reference?.(terms.rate, from, through) ?? null) : null;
	return (
		composedRateFactor(
			terms.rate,
			quoted,
			1,
			(terms.rate.fixedPeriod === "YEARLY" ? 1 / 12 : 1) * months,
		) - 1
	);
}
function nextWeekday(value: string): string {
	const date = new Date(`${civilDate(value)}T12:00:00Z`);
	while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
	return date.toISOString().slice(0, 10);
}
export function buildContractSchedule(
	terms: LoanContractTerms,
	revision = 1,
	reference?: LoanReference,
): ContractInstallment[] {
	validateLoanTerms(terms);
	const currency = terms.currency;
	const units = (amount: number) => toMinorUnits(roundMoney(amount, currency), currency);
	let balance = units(
		terms.charges
			.filter(row => row.financed)
			.reduce((sum, row) => sum + row.amount, terms.principalAmount),
	);
	if (terms.amortization === "MANUAL")
		return terms.manualSchedule!.map((row, index) => {
			balance -= units(row.principal);
			return {
				...row,
				balance: fromMinorUnits(balance, currency),
				id: `${revision}:${index + 1}`,
				number: index + 1,
			};
		});
	let initialAmortizing = balance;
	const remainingCount = terms.totalInstallments - terms.graceMonths;
	const recurringCharges = units(
		terms.charges.filter(row => row.recurring).reduce((sum, row) => sum + row.amount, 0),
	);
	const upfrontCharges = units(
		terms.charges
			.filter(row => !row.financed && !row.recurring)
			.reduce((sum, row) => sum + row.amount, 0),
	);
	const actual = terms.dayCount === "ACTUAL_30";
	const dueAt = (index: number) => {
		const nominal = shiftMonths(terms.firstDueDate, index);
		return terms.workingDueDate ? nextWeekday(nominal) : nominal;
	};
	const periodRate = (index: number) =>
		monthlyLoanRate(
			terms,
			index ? dueAt(index - 1) : terms.startDate,
			dueAt(index),
			reference,
			civilDays(index ? dueAt(index - 1) : terms.startDate, dueAt(index)) / 30,
		);
	const actualRates = actual
		? Array.from({ length: terms.totalInstallments }, (_, i) => periodRate(i))
		: [];
	// With a fixed rate, lenders that accrue by elapsed days quote one installment for the whole term.
	const level = actual && terms.amortization === "PRICE" && !terms.rate.indicator;
	let quoted: number | undefined;
	return Array.from({ length: terms.totalInstallments }, (_, index) => {
		const dueDate = dueAt(index);
		const previousDate = index
			? actual || terms.workingDueDate
				? dueAt(index - 1)
				: shiftMonths(terms.firstDueDate, index - 1)
			: terms.startDate;
		const rate = actual ? actualRates[index]! : monthlyLoanRate(terms, previousDate, dueDate, reference);
		// Days between contract and first due date drive the first period's interest (30-day months), as lenders do.
		const firstRate = actual
			? rate
			: index === 0 && previousDate !== shiftMonths(dueDate, -1)
				? monthlyLoanRate(
						terms,
						previousDate,
						dueDate,
						reference,
						civilDays(previousDate, dueDate) / 30,
					)
				: rate;
		let interest = Math.round(balance * firstRate);
		let principal = 0;
		if (index < terms.graceMonths) {
			if (terms.graceInterest === "CAPITALIZE") {
				balance += interest;
				interest = 0;
			}
			initialAmortizing = balance;
		} else {
			const left = terms.totalInstallments - index;
			// Equal installments: the first period's extra (or missing) days are folded into the balance.
			const base = index === 0 ? (balance * (1 + firstRate)) / (1 + rate) : balance;
			let fixed =
				rate === 0 ? Math.round(base / left) : Math.round((base * rate) / (1 - (1 + rate) ** -left));
			if (actual) {
				// Equal installments over uneven periods: balance = Σ fixed / Π(1 + rate).
				let discount = 1;
				let annuity = 0;
				for (let step = index; step < terms.totalInstallments; step++) {
					discount *= 1 + actualRates[step]!;
					annuity += 1 / discount;
				}
				fixed = quoted ?? Math.round(balance / annuity);
				if (level) quoted = fixed;
			}
			principal =
				index === terms.totalInstallments - 1
					? balance
					: terms.amortization === "PRICE"
						? Math.min(balance, Math.max(0, fixed - interest))
						: Math.min(
								balance,
								Math.floor(initialAmortizing / remainingCount) +
									(index - terms.graceMonths < initialAmortizing % remainingCount ? 1 : 0),
							);
			balance -= principal;
			// The rounding left over the term is absorbed by the last interest, not by the installment.
			if (level && index === terms.totalInstallments - 1 && fixed >= principal)
				interest = fixed - principal;
		}
		return {
			balance: fromMinorUnits(balance, currency),
			charges: fromMinorUnits(recurringCharges + (index === 0 ? upfrontCharges : 0), currency),
			dueDate,
			id: `${revision}:${index + 1}`,
			interest: fromMinorUnits(interest, currency),
			number: index + 1,
			principal: fromMinorUnits(principal, currency),
		};
	});
}
export function createLoanContract(
	loanId: string,
	institutionId: string | null,
	terms: LoanContractTerms,
	reference?: LoanReference,
): LoanContractBook {
	return {
		institutionId,
		loanId,
		receipts: [],
		revision: 1,
		versions: [
			{
				effectiveDate: terms.startDate,
				reason: "CREATE",
				revision: 1,
				schedule: buildContractSchedule(terms, 1, reference),
				terms: structuredClone(terms),
			},
		],
	};
}
export function activeLoanVersion(book: LoanContractBook): LoanContractVersion {
	const version = book.versions.at(-1);
	if (!version || version.revision !== book.revision) throw new Error("Versão contratual inválida");
	return version;
}
/** Object keys in a stable order, so equivalent records compare by text. */
const canonicalJson = (value: unknown): string =>
	JSON.stringify(value, (_key, item: unknown) =>
		item && typeof item === "object" && !Array.isArray(item)
			? Object.fromEntries(
					Object.keys(item)
						.sort()
						.map(key => [key, (item as Record<string, unknown>)[key]]),
				)
			: item,
	);
/** Whether a version repeats the previous one's conditions and schedule, ignoring revision-scoped ids. */
export function sameLoanConditions(
	left: Pick<LoanContractVersion, "schedule" | "terms">,
	right: Pick<LoanContractVersion, "schedule" | "terms">,
): boolean {
	const shape = ({ schedule, terms }: Pick<LoanContractVersion, "schedule" | "terms">) =>
		canonicalJson({
			schedule: schedule.map(({ id: _id, ...row }) => row),
			terms,
		});
	return shape(left) === shape(right);
}
export interface LoanOperationFloor {
	date: string;
	/** What happened on `date`: the contract's creation, an alteration or another operation. */
	reason: LoanContractVersion["reason"];
}
/**
 * Date from which the contract takes new operations. An edit saved without changing anything (the editor resends
 * the terms it was given) does not move it, so it never locks out payments dated before that day.
 */
export function loanOperationFloor(book: Pick<LoanContractBook, "versions">): LoanOperationFloor {
	let index = book.versions.length - 1;
	while (index > 0) {
		const current = book.versions[index]!;
		if (current.reason !== "EDIT" || !sameLoanConditions(book.versions[index - 1]!, current)) break;
		index--;
	}
	const version = book.versions[Math.max(0, index)]!;
	return { date: version.effectiveDate, reason: version.reason };
}
/** Payments that count: a deleted one stays in the book, paired with its reversal, only so it is never booked again. */
export function standingLoanReceipts(book: LoanContractBook): LoanReceipt[] {
	const reversed = new Set(book.receipts.map(row => row.reversesId));
	return book.receipts.filter(row => row.kind !== "REVERSAL" && !reversed.has(row.id));
}
/** Standing receipts newest first: latest date, then latest time of day. */
export function loanReceiptHistory(book: LoanContractBook): LoanReceipt[] {
	return standingLoanReceipts(book).sort(
		(left, right) =>
			right.date.localeCompare(left.date) || (right.time ?? "").localeCompare(left.time ?? ""),
	);
}
/** Installment numbers a receipt settled, ascending; ids come from the contract version that issued them. */
export function loanReceiptInstallments(book: LoanContractBook, receipt: LoanReceipt): number[] {
	const numbers = receipt.allocations
		.map(allocation => {
			for (let index = book.versions.length - 1; index >= 0; index--) {
				const row = book.versions[index]!.schedule.find(item => item.id === allocation.installmentId);
				if (row) return row.number;
			}
			return null;
		})
		.filter((number): number is number => number !== null);
	return [...new Set(numbers)].sort((left, right) => left - right);
}
/** Whether the receipt paid only part of an installment, leaving the rest for a later payment. */
export function loanReceiptIsPartial(book: LoanContractBook, receipt: LoanReceipt): boolean {
	return receipt.allocations.some(allocation => {
		for (let index = book.versions.length - 1; index >= 0; index--) {
			const row = book.versions[index]!.schedule.find(item => item.id === allocation.installmentId);
			if (row)
				return (
					allocation.principal + allocation.interest + allocation.charges <
					row.principal + row.interest + row.charges - 0.005
				);
		}
		return false;
	});
}
export function outstandingLoanSchedule(book: LoanContractBook): ContractInstallment[] {
	const version = activeLoanVersion(book);
	const paid = standingLoanReceipts(book).flatMap(row => row.allocations);
	return version.schedule
		.map(row => {
			const allocations = paid.filter(allocation => allocation.installmentId === row.id);
			return {
				...row,
				charges: roundMoney(
					Math.max(
						0,
						row.charges - allocations.reduce((sum, allocation) => sum + allocation.charges, 0),
					),
					version.terms.currency,
				),
				interest: roundMoney(
					row.interest - allocations.reduce((sum, allocation) => sum + allocation.interest, 0),
					version.terms.currency,
				),
				principal: roundMoney(
					Math.max(
						0,
						row.principal -
							allocations.reduce((sum, allocation) => sum + allocation.principal, 0),
					),
					version.terms.currency,
				),
			};
		})
		.filter(row => Math.abs(row.principal + row.interest + row.charges) > 0.0000001);
}
/**
 * Principal and interest of an installment as the lender counts them: its unrounded installment when the row is
 * that installment in cents, otherwise (partly paid, SAC, manual) the row itself.
 */
function installmentFace(row: ContractInstallment, terms: LoanContractTerms): number {
	const face = row.principal + row.interest;
	return terms.amortization === "PRICE" &&
		terms.nominalInstallment !== undefined &&
		Math.abs(face - roundMoney(terms.nominalInstallment, terms.currency)) <= 0.01
		? terms.nominalInstallment
		: face;
}
/** Total still due under the contract: only the sum is rounded, never each installment. */
export function loanScheduleTotal(rows: ContractInstallment[], terms: LoanContractTerms): number {
	return roundMoney(
		rows.reduce((sum, row) => sum + installmentFace(row, terms) + row.charges, 0),
		terms.currency,
	);
}
/**
 * Monthly discount periods from `date` to each installment. Whole-month contracts accrue one period per
 * due date, so only the elapsed share of the current period (between two due dates) is fractional.
 */
function monthlyDiscountCycle(
	terms: LoanContractTerms,
	date: string,
): { dueDates: string[]; end: number; elapsed: number } | null {
	const dueDates =
		terms.amortization === "MANUAL"
			? (terms.manualSchedule ?? []).map(row => row.dueDate)
			: Array.from({ length: terms.totalInstallments }, (_, index) => {
					const nominal = shiftMonths(terms.firstDueDate, index);
					return terms.workingDueDate ? nextWeekday(nominal) : nominal;
				});
	const end = dueDates.findIndex(dueDate => dueDate > date);
	if (end < 0) return null;
	const start = end > 0 ? dueDates[end - 1]! : terms.startDate;
	const span = Math.max(1, civilDays(start, dueDates[end]!));
	const elapsed = Math.min(1, Math.max(0, civilDays(start, date) / span));
	return { dueDates, elapsed, end };
}

export function simulateLoanOperation(
	book: LoanContractBook,
	input: LoanSimulationInput,
	reference?: LoanReference,
): LoanSimulation {
	civilDate(input.date);
	const { terms } = activeLoanVersion(book);
	if (input.date < loanOperationFloor(book).date || book.successorLoanId)
		throw new Error("Contrato indisponível nesta data");
	const currency = terms.currency;
	const round = (amount: number) => roundMoney(amount, currency);
	const rows = outstandingLoanSchedule(book);
	if (!rows.length) throw new Error("Empréstimo quitado");
	// Advancing every remaining installment is the payoff, wherever it was chosen from.
	if ((input.mode === "FRONT" || input.mode === "BACK") && input.count === rows.length)
		input = { ...input, mode: "PAYOFF" };
	const beforeTotal = loanScheduleTotal(rows, terms);
	let selected: ContractInstallment[] = [];
	let schedule = structuredClone(rows);
	let allocations: LoanAllocation[] = [];
	let amount = 0;
	let discount = 0;
	if (input.mode === "REDUCE_PAYMENT" || input.mode === "REDUCE_TERM") {
		positive(input.amount!, false);
		if (terms.amortization === "MANUAL") throw new Error("Cronograma manual exige seleção de parcelas");
		if (rows.some(row => row.dueDate < input.date))
			throw new Error("Regularize parcelas vencidas antes de amortizar");
		const principal = round(rows.reduce((sum, row) => sum + row.principal, 0));
		if (input.amount! > principal) throw new Error("Amortização excede principal restante");
		if (round(input.amount!) === principal) {
			const payoff = simulateLoanOperation(book, { ...input, mode: "PAYOFF" }, reference);
			return { ...payoff, input: structuredClone(input) };
		}
		const principalReduction = round(input.amount!);
		const nextDue = rows[0]!;
		const periodStart =
			shiftMonths(nextDue.dueDate, -1) > terms.startDate
				? shiftMonths(nextDue.dueDate, -1)
				: terms.startDate;
		const elapsed = Math.max(
			0,
			Math.min(
				1,
				civilDays(periodStart, input.date) / Math.max(1, civilDays(periodStart, nextDue.dueDate)),
			),
		);
		const accrued = round(nextDue.interest * (principalReduction / principal) * elapsed);
		amount = round(principalReduction + accrued);
		const left = round(principal - principalReduction);
		const revision = book.revision + 1;
		let count = rows.length;
		if (input.mode === "REDUCE_TERM" && left > 0) {
			const rate = monthlyLoanRate(terms, input.date, rows[0]!.dueDate, reference);
			const payment = rows[0]!.principal + rows[0]!.interest;
			count =
				terms.amortization === "SAC"
					? Math.ceil(left / Math.max(0.000001, rows[0]!.principal))
					: rate <= 0
						? Math.ceil(left / Math.max(0.000001, payment))
						: Math.ceil(-Math.log(1 - (left * rate) / payment) / Math.log1p(rate));
			count = Math.max(1, Math.min(rows.length, count));
		}
		schedule =
			left === 0
				? []
				: buildContractSchedule(
						{
							...terms,
							charges: terms.charges.filter(row => row.recurring),
							firstDueDate: rows[0]!.dueDate,
							graceMonths: 0,
							principalAmount: left,
							startDate: input.date,
							totalInstallments: count,
						},
						revision,
						reference,
					);
		if (schedule[0]) {
			const recurring = terms.charges
				.filter(charge => charge.recurring)
				.reduce((sum, charge) => sum + charge.amount, 0);
			schedule[0].charges = round(schedule[0].charges + Math.max(0, rows[0]!.charges - recurring));
		}
		// Settle the old schedule; its replacement is recorded as a new immutable version.
		allocations = rows.map(row => ({
			charges: row.charges,
			discount: 0,
			installmentId: row.id,
			interest: row.interest,
			principal: row.principal,
		}));
		discount = round(beforeTotal - amount - loanScheduleTotal(schedule, terms));
	} else {
		if (input.mode === "PAYOFF") selected = rows;
		else if (input.mode === "SELECTED") {
			const ids = new Set(input.installmentIds);
			selected = rows.filter(row => ids.has(row.id));
			if (!ids.size || selected.length !== ids.size) throw new Error("Seleção de parcelas inválida");
		} else {
			if (!Number.isInteger(input.count) || input.count! < 1 || input.count! > rows.length)
				throw new Error("Quantidade inválida");
			selected = (input.mode === "BACK" ? rows.toReversed() : rows).slice(0, input.count);
		}
		const cycle = terms.dayCount === "ACTUAL_30" ? null : monthlyDiscountCycle(terms, input.date);
		const quoteRounding = terms.quoteRounding ?? "PER_INSTALLMENT";
		for (const row of selected) {
			const rate =
				row.dueDate <= input.date ? 0 : monthlyLoanRate(terms, input.date, row.dueDate, reference);
			let months = 0;
			if (row.dueDate > input.date) {
				if (terms.dayCount === "ACTUAL_30")
					// Lenders that accrue by elapsed days discount over the same 30-day month.
					months = civilDays(input.date, row.dueDate) / 30;
				else if (cycle) {
					const index =
						cycle.dueDates[row.number - 1] === row.dueDate
							? row.number - 1
							: cycle.dueDates.indexOf(row.dueDate);
					months =
						index < 0
							? civilDays(input.date, row.dueDate) / (365 / 12)
							: Math.max(0, 1 + index - cycle.end - cycle.elapsed);
				} else months = civilDays(input.date, row.dueDate) / (365 / 12);
			}
			const nominal = row.principal + row.interest + row.charges;
			// Charges are contractual: discounts apply to principal/interest only unless creditor quote overrides.
			const wholeContractBalance =
				input.mode === "PAYOFF" && terms.dayCount !== "ACTUAL_30" && row.dueDate > input.date;
			const present =
				terms.discount === "NO_DISCOUNT"
					? nominal
					: wholeContractBalance
						? // Whole-month contracts settle the outstanding balance, not future interest.
							row.principal + row.charges
						: installmentFace(row, terms) / (1 + rate) ** months + row.charges;
			const saved = Math.max(
				0,
				quoteRounding === "TOTAL" ? nominal - present : round(nominal - present),
			);
			allocations.push({
				charges: row.charges,
				discount: saved,
				installmentId: row.id,
				interest: row.interest,
				principal: row.principal,
			});
			amount +=
				(quoteRounding === "TOTAL" ? present : nominal - saved) +
				loanInstallmentLateCharges(book, row, input.date);
			discount += saved;
		}
		const selectedIds = new Set(selected.map(row => row.id));
		schedule = schedule.filter(row => !selectedIds.has(row.id));
	}
	amount = round(amount);
	discount = round(discount);
	if ((terms.quoteRounding ?? "PER_INSTALLMENT") === "TOTAL" && allocations.length) {
		const allocated = round(allocations.reduce((sum, allocation) => sum + allocation.discount, 0));
		const delta = round(discount - allocated);
		if (delta) allocations[0]!.discount = round(allocations[0]!.discount + delta);
	}
	let quoteShortfall = 0;
	if (input.quotedAmount !== undefined) {
		positive(input.quotedAmount, false);
		quoteShortfall = shortfallOfQuote(book, input, reference);
		const delta = round(amount - input.quotedAmount);
		amount = round(input.quotedAmount);
		discount = round(discount + delta);
		if (allocations[0]) allocations[0].discount = round(allocations[0].discount + delta);
	}
	const afterTotal = loanScheduleTotal(schedule, terms);
	return {
		afterMaturity: schedule.at(-1)?.dueDate ?? input.date,
		afterTotal,
		allocations,
		amount,
		beforeMaturity: rows.at(-1)!.dueDate,
		beforeTotal,
		charges: round(
			selected.reduce(
				(sum, row) => sum + row.charges + loanInstallmentLateCharges(book, row, input.date),
				0,
			),
		),
		currency,
		discount,
		input: structuredClone(input),
		interestSaved: round(beforeTotal - amount - afterTotal),
		...(quoteShortfall > 0 && { quoteShortfall }),
		revision: book.revision,
		schedule,
	};
}
/**
 * Interprets an actual amount paid as an anticipation of whole pending installments, from the first
 * or the last ones: it settles the smallest group whose anticipation value covers the amount. The
 * paid amount is the contract quote, so the difference to the installments' value is a discount.
 */
export function simulateLoanAnticipationByAmount(
	book: LoanContractBook,
	input: { date: string; amount: number; mode?: "FRONT" | "BACK" },
	reference?: LoanReference,
): LoanSimulation {
	civilDate(input.date);
	const { terms } = activeLoanVersion(book);
	const currency = terms.currency;
	positive(input.amount, false);
	const amount = roundMoney(input.amount, currency);
	if (amount <= 0) throw new Error("Valor financeiro inválido");
	const rows = outstandingLoanSchedule(book);
	if (!rows.length) throw new Error("Empréstimo quitado");
	const order = input.mode ?? "BACK";
	const simulateCount = (count: number) =>
		simulateLoanOperation(
			book,
			{ count, date: input.date, mode: count === rows.length ? "PAYOFF" : order },
			reference,
		);
	let low = 1;
	let high = rows.length;
	let chosen = 0;
	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		if (simulateCount(middle).amount >= amount) {
			chosen = middle;
			high = middle - 1;
		} else low = middle + 1;
	}
	if (!chosen) throw new Error("Pagamento excede saldo das parcelas");
	return simulateLoanOperation(
		book,
		{
			count: chosen,
			date: input.date,
			mode: chosen === rows.length ? "PAYOFF" : order,
			quotedAmount: amount,
		},
		reference,
	);
}
/** Compares with the present value, so a legitimate early-payment discount is never mistaken for a typo. */
function shortfallOfQuote(
	book: LoanContractBook,
	{ quotedAmount, ...input }: LoanSimulationInput,
	reference?: LoanReference,
): number {
	const version = activeLoanVersion(book);
	const { amount } = simulateLoanOperation(
		{
			...book,
			versions: [
				...book.versions.slice(0, -1),
				{ ...version, terms: { ...version.terms, discount: "PRESENT_VALUE" } },
			],
		},
		input,
		reference,
	);
	const missing = roundMoney(amount - quotedAmount!, version.terms.currency);
	return missing > amount * QUOTE_TOLERANCE ? missing : 0;
}
/** Settling installments for far less than they are worth forgives debt: it must be explicitly accepted. */
export function assertLoanQuoteAccepted(simulation: LoanSimulation, accepted?: boolean): void {
	if (simulation.quoteShortfall && !accepted)
		throw new Error(
			"Valor real muito abaixo do valor das parcelas. Confira o valor ou confirme o desconto do credor",
		);
}
export function applyLoanSimulation(
	book: LoanContractBook,
	simulation: LoanSimulation,
	payment: Pick<LoanReceipt, "id" | "accountId" | "accountCurrency" | "accountAmount" | "time">,
	reference?: LoanReference,
): LoanContractBook {
	if (book.revision !== simulation.revision || book.receipts.some(row => row.id === payment.id))
		throw new Error("Simulação desatualizada");
	const fresh = simulateLoanOperation(book, simulation.input, reference);
	if (canonicalLoanValue(fresh) !== canonicalLoanValue(simulation))
		throw new Error("Simulação mudou; revise novamente");
	const next = structuredClone(book);
	const version = activeLoanVersion(book);
	const revision = book.revision + 1;
	next.revision = revision;
	next.receipts.push({
		...payment,
		allocations: simulation.allocations,
		amount: simulation.amount,
		date: simulation.input.date,
		kind: simulation.input.mode === "PAYOFF" ? "PAYOFF" : "ADVANCE",
		lateCharges: Math.max(
			0,
			roundMoney(
				simulation.charges - simulation.allocations.reduce((sum, row) => sum + row.charges, 0),
				simulation.currency,
			),
		),
	});
	// Each version carries only open balances and new IDs; receipt history stays immutable.
	next.versions.push({
		effectiveDate: simulation.input.date,
		reason: "ADVANCE",
		receiptId: payment.id,
		revision,
		schedule: simulation.schedule.map(row => ({ ...row, id: `${revision}:${row.number}` })),
		terms: structuredClone(version.terms),
	});
	return next;
}
export function loanInstallmentLateCharges(
	book: LoanContractBook,
	row: ContractInstallment,
	date: string,
): number {
	const { terms } = activeLoanVersion(book);
	const round = (amount: number) => roundMoney(amount, terms.currency);
	const reversed = new Set(
		book.receipts.filter(receipt => receipt.kind === "REVERSAL").map(receipt => receipt.reversesId),
	);
	const earlier = book.receipts.filter(
		receipt =>
			!reversed.has(receipt.id) &&
			receipt.kind === "PAYMENT" &&
			receipt.allocations.some(allocation =>
				book.versions.some(version =>
					version.schedule.some(
						item => item.id === allocation.installmentId && item.dueDate === row.dueDate,
					),
				),
			),
	);
	// ISO civil dates sort lexicographically.
	const lastDate = [row.dueDate, ...earlier.map(receipt => receipt.date)].sort().at(-1)!;
	const days = Math.max(0, civilDays(lastDate, date));
	return days
		? round(
				(row.principal + row.interest + row.charges) *
					((earlier.length ? 0 : terms.lateFinePercent) / 100 +
						((terms.lateMonthlyPercent / 100) * days) / 30),
			)
		: 0;
}
/** Records a regular payment of one or more whole installments; partial payments are refused. */
export function recordLoanPayment(
	book: LoanContractBook,
	input: Pick<
		LoanReceipt,
		"id" | "date" | "amount" | "accountId" | "accountCurrency" | "accountAmount" | "time"
	> & {
		installmentIds?: string[];
		expectedRevision: number;
	},
): LoanContractBook {
	civilDate(input.date);
	positive(input.amount, false);
	if (input.expectedRevision !== book.revision || book.receipts.some(row => row.id === input.id))
		throw new Error("Contrato mudou; revise pagamento");
	const { terms } = activeLoanVersion(book);
	if (input.date < loanOperationFloor(book).date || book.successorLoanId)
		throw new Error("Contrato indisponível nesta data");
	const round = (amount: number) => roundMoney(amount, terms.currency);
	const rows = outstandingLoanSchedule(book).filter(
		row => !input.installmentIds || input.installmentIds.includes(row.id),
	);
	let remaining = round(input.amount);
	const allocations: LoanAllocation[] = [];
	let lateCharges = 0;
	for (const row of rows) {
		if (remaining <= 0) break;
		const extra = loanInstallmentLateCharges(book, row, input.date);
		// Late charges must be covered before allocating to an installment.
		if (extra > remaining) throw new Error("Pagamento não cobre encargos de atraso");
		remaining = round(remaining - extra);
		lateCharges = round(lateCharges + extra);
		const total = round(row.charges + row.interest + row.principal);
		if (remaining < total) throw new Error("Empréstimos são pagos apenas por parcela inteira");
		remaining = round(remaining - total);
		allocations.push({
			charges: row.charges,
			discount: 0,
			installmentId: row.id,
			interest: row.interest,
			principal: row.principal,
		});
	}
	if (remaining > 0 || !allocations.length)
		throw new Error("Pagamento excede saldo das parcelas selecionadas");
	const next = structuredClone(book);
	next.receipts.push({
		accountAmount: input.accountAmount,
		accountCurrency: input.accountCurrency,
		accountId: input.accountId,
		allocations,
		amount: round(input.amount),
		date: input.date,
		id: input.id,
		kind: "PAYMENT",
		...(input.time !== undefined && { time: input.time }),
		lateCharges,
	});
	// Revision also advances for receipts, protecting previews from concurrent payments.
	const schedule = outstandingLoanSchedule(next);
	next.revision++;
	next.versions.push({
		effectiveDate: input.date,
		reason: "EDIT",
		receiptId: input.id,
		revision: next.revision,
		schedule: schedule.map(row => ({ ...row, id: `${next.revision}:${row.number}` })),
		terms: structuredClone(terms),
	});
	return next;
}
export function reverseLoanReceipt(
	book: LoanContractBook,
	receiptId: string,
	id: string,
	date: string,
	expectedRevision: number,
): LoanContractBook {
	civilDate(date);
	if (expectedRevision !== book.revision || book.receipts.some(row => row.id === id))
		throw new Error("Contrato mudou");
	const reversed = new Set(book.receipts.filter(row => row.kind === "REVERSAL").map(row => row.reversesId));
	const receipt = book.receipts.findLast(row => row.kind !== "REVERSAL" && !reversed.has(row.id));
	if (!receipt || receipt.id !== receiptId || receipt.kind === "REVERSAL" || receipt.kind === "REFINANCE")
		throw new Error("Exclua primeiro os pagamentos mais recentes deste empréstimo");
	if (date < receipt.date || date < loanOperationFloor(book).date)
		throw new Error("Estorno anterior ao pagamento");
	if (activeLoanVersion(book).receiptId !== receiptId || activeLoanVersion(book).termsEdited)
		throw new Error("O contrato mudou depois deste pagamento, que não pode mais ser excluído");
	const next = structuredClone(book);
	const operationIndex = book.versions.findIndex(
		version => version.receiptId === receiptId && version.reason !== "REVERSAL",
	);
	const previous = book.versions[operationIndex - 1];
	if (!previous) throw new Error("Versão anterior ausente");
	next.revision++;
	next.receipts.push({
		...structuredClone(receipt),
		accountAmount: receipt.accountAmount === null ? null : -receipt.accountAmount,
		allocations: [],
		amount: -receipt.amount,
		date,
		id,
		kind: "REVERSAL",
		lateCharges: -receipt.lateCharges,
		reversesId: receiptId,
	});
	// Snapshot before the latest operation already excludes all earlier payments.
	next.versions.push({
		...structuredClone(previous),
		effectiveDate: date,
		reason: "REVERSAL",
		revision: next.revision,
		schedule: previous.schedule.map(row => ({ ...row, id: `${next.revision}:${row.number}` })),
	});
	return next;
}
/** Deletes the newest payment: its installments are due again, as if it had never been made. */
export function removeLoanReceipt(
	book: LoanContractBook,
	receiptId: string,
	id: string,
	expectedRevision: number,
): LoanContractBook {
	const receipt = book.receipts.find(row => row.id === receiptId);
	if (!receipt) throw new Error("Pagamento não encontrado");
	// ISO civil dates sort lexicographically.
	const date = [receipt.date, loanOperationFloor(book).date].sort().at(-1)!;
	const next = reverseLoanReceipt(book, receiptId, id, date, expectedRevision);
	const operation = book.versions.findIndex(
		version => version.receiptId === receiptId && version.reason !== "REVERSAL",
	);
	// The deleted payment must not hold back the date of the next one.
	activeLoanVersion(next).effectiveDate = book.versions[operation - 1]!.effectiveDate;
	return next;
}

/**
 * Corrects how much a standing payment really cost, e.g. after its account expense was fixed. The installments an
 * advance or payoff settled were chosen by the user, so only its discount changes; a regular payment is allocated
 * again, which is possible only while nothing was built on top of it.
 */
export function correctLoanReceiptAmount(
	book: LoanContractBook,
	receiptId: string,
	input: { amount: number; accountAmount: number | null },
): LoanContractBook {
	positive(input.amount, false);
	const { currency } = activeLoanVersion(book).terms;
	const amount = roundMoney(input.amount, currency);
	const next = structuredClone(book);
	const receipt = next.receipts.find(row => row.id === receiptId);
	if (
		!receipt ||
		receipt.kind === "REVERSAL" ||
		receipt.kind === "REFINANCE" ||
		next.receipts.some(row => row.reversesId === receiptId)
	)
		throw new Error("Pagamento não encontrado");
	const delta = roundMoney(receipt.amount - amount, currency);
	receipt.accountAmount = input.accountAmount;
	if (!delta) return next;
	const [first] = receipt.allocations;
	if (!first || receipt.kind !== "PAYMENT" || receipt.allocations.some(row => row.discount)) {
		receipt.amount = amount;
		if (first) first.discount = roundMoney(first.discount + delta, currency);
		return next;
	}
	const operation = next.versions.findIndex(row => row.receiptId === receiptId);
	if (
		operation < 1 ||
		activeLoanVersion(book).receiptId !== receiptId ||
		activeLoanVersion(book).termsEdited
	)
		throw new Error("O contrato mudou depois deste pagamento, cujo valor não pode mais ser corrigido");
	const previous = next.versions[operation - 1]!;
	const replayed = recordLoanPayment(
		{
			...next,
			receipts: next.receipts.filter(row => row.id !== receiptId),
			revision: previous.revision,
			versions: next.versions.slice(0, operation),
		},
		{ ...receipt, amount, expectedRevision: previous.revision },
	);
	const { allocations, lateCharges } = replayed.receipts.at(-1)!;
	Object.assign(receipt, { allocations, amount, lateCharges });
	next.revision++;
	next.versions.push({
		...activeLoanVersion(replayed),
		revision: next.revision,
		schedule: activeLoanVersion(replayed).schedule.map(row => ({
			...row,
			id: `${next.revision}:${row.number}`,
		})),
	});
	return next;
}

/** Refinancing settles debt without inventing an income/outflow; any cash difference is booked explicitly. */
export function restructureLoanContract(
	book: LoanContractBook,
	input: {
		expectedRevision: number;
		successorId: string;
		institutionId: string;
		terms: LoanContractTerms;
		kind: "RENEGOTIATE" | "PORTABILITY";
		settlementAmount: number;
		receiptId: string;
	},
	reference?: LoanReference,
): { source: LoanContractBook; successor: LoanContractBook } {
	if (book.revision !== input.expectedRevision || book.successorLoanId || input.successorId === book.loanId)
		throw new Error("Contrato mudou");
	if (input.terms.currency !== activeLoanVersion(book).terms.currency)
		throw new Error("Renegociação exige mesma moeda");
	const simulation = simulateLoanOperation(
		book,
		{ date: input.terms.startDate, mode: "PAYOFF", quotedAmount: input.settlementAmount },
		reference,
	);
	const source = applyLoanSimulation(
		book,
		simulation,
		{ accountAmount: null, accountCurrency: null, accountId: null, id: input.receiptId },
		reference,
	);
	source.receipts.at(-1)!.kind = "REFINANCE";
	source.versions.at(-1)!.reason = input.kind;
	source.successorLoanId = input.successorId;
	const successor = createLoanContract(input.successorId, input.institutionId, input.terms, reference);
	successor.predecessorLoanId = book.loanId;
	successor.versions[0]!.reason = input.kind;
	return { source, successor };
}

function canonicalLoanValue(value: unknown): string {
	const normalize = (item: unknown): unknown =>
		Array.isArray(item)
			? item.map(normalize)
			: item && typeof item === "object"
				? Object.fromEntries(
						Object.entries(item)
							.sort(([a], [b]) => a.localeCompare(b))
							.map(([key, child]) => [key, normalize(child)]),
					)
				: item;
	return JSON.stringify(normalize(value));
}

export function sameLoanContract(a: unknown, b: unknown): boolean {
	return canonicalLoanValue(a) === canonicalLoanValue(b);
}

/** What was contracted: edits made after the first payment restate only what was still due. */
export function contractedLoanTerms(book: LoanContractBook): LoanContractTerms {
	const paid = book.versions.findIndex(version => version.receiptId);
	if (paid > 0) return book.versions[paid - 1]!.terms;
	return (book.receipts.length ? book.versions[0]! : activeLoanVersion(book)).terms;
}
/**
 * Contract rules shared by every version. Principal, installment count, first due date and grace define
 * the scope of what is still due, so a correction keeps them per version.
 */
type LoanRuleTerms = Pick<
	LoanContractTerms,
	| "amortization"
	| "charges"
	| "currency"
	| "dayCount"
	| "discount"
	| "graceInterest"
	| "lateFinePercent"
	| "lateMonthlyPercent"
	| "nominalInstallment"
	| "quoteRounding"
	| "rate"
	| "workingDueDate"
>;
const loanRuleTerms = (terms: LoanContractTerms): LoanRuleTerms => ({
	amortization: terms.amortization,
	charges: terms.charges,
	currency: terms.currency,
	dayCount: terms.dayCount,
	discount: terms.discount,
	graceInterest: terms.graceInterest,
	lateFinePercent: terms.lateFinePercent,
	lateMonthlyPercent: terms.lateMonthlyPercent,
	nominalInstallment: terms.nominalInstallment,
	quoteRounding: terms.quoteRounding,
	rate: terms.rate,
	workingDueDate: terms.workingDueDate,
});
const financedChargesTotal = (charges: readonly LoanCharge[]) =>
	charges.filter(row => row.financed).reduce((sum, row) => sum + row.amount, 0);
function carryLoanRuleTerms(target: LoanContractTerms, source: LoanContractTerms): LoanContractTerms {
	// A manual schedule validates against its own version's installment count, so it keeps both fields.
	const manual = target.amortization === "MANUAL" || source.amortization === "MANUAL";
	return {
		...target,
		...(manual
			? {}
			: {
					amortization: source.amortization,
					charges: structuredClone(source.charges),
					// Financed charges are part of the total contracted, which an edit never changes.
					principalAmount: roundMoney(
						target.principalAmount +
							financedChargesTotal(target.charges) -
							financedChargesTotal(source.charges),
						target.currency,
					),
				}),
		currency: source.currency,
		dayCount: source.dayCount,
		discount: source.discount,
		graceInterest: source.graceInterest,
		lateFinePercent: source.lateFinePercent,
		lateMonthlyPercent: source.lateMonthlyPercent,
		nominalInstallment: source.nominalInstallment,
		quoteRounding: source.quoteRounding,
		rate: structuredClone(source.rate),
		workingDueDate: source.workingDueDate,
	};
}
/**
 * Whether saving `terms` changes the active contract conditions. With payments the editor restates what is
 * still due as the terms of the remainder, so scope fields are compared through the schedule they build.
 */
export function loanContractEditChanges(
	book: LoanContractBook,
	terms: LoanContractTerms,
	reference?: LoanReference,
): boolean {
	const version = activeLoanVersion(book);
	const schedule = buildContractSchedule(terms, book.revision + 1, reference);
	const open = outstandingLoanSchedule(book);
	if (
		canonicalJson(loanRuleTerms(version.terms)) !== canonicalJson(loanRuleTerms(terms)) ||
		(!book.receipts.length &&
			(version.terms.startDate !== terms.startDate || version.terms.graceMonths !== terms.graceMonths))
	)
		return true;
	if (open.length !== schedule.length) return true;
	return open.some((row, index) => {
		const next = schedule[index]!;
		return (
			row.dueDate !== next.dueDate ||
			row.principal !== next.principal ||
			row.interest !== next.interest ||
			row.charges !== next.charges
		);
	});
}
const manualScheduleRows = (rows: readonly ContractInstallment[]) =>
	rows.map(({ charges, dueDate, interest, principal }) => ({ charges, dueDate, interest, principal }));
/**
 * Whether part of the contract is already settled, by payments or by a schedule aligned to the bank. What is
 * still due is then derived from the contract and the payments, never stated by whoever edits it.
 */
export function loanContractStarted(book: LoanContractBook): boolean {
	if (book.receipts.length) return true;
	const { schedule, terms } = activeLoanVersion(book);
	if (schedule.length !== terms.totalInstallments || schedule[0]?.number !== 1) return true;
	// Capitalized grace interest raises the scheduled principal by itself.
	if (terms.graceMonths) return false;
	const scheduled = schedule.reduce((sum, row) => sum + row.principal, 0);
	return Math.abs(scheduled - terms.principalAmount - financedChargesTotal(terms.charges)) > 0.005;
}
/** Conditions shown for editing: the whole contract as signed, including the installments already settled. */
export function editableLoanTerms(book: LoanContractBook): LoanContractTerms {
	const active = structuredClone(activeLoanVersion(book).terms);
	if (!loanContractStarted(book)) return active;
	const contracted = contractedLoanTerms(book);
	const open = outstandingLoanSchedule(book);
	const { paidInstallments, totalInstallments } = loanContractSummary(book);
	// An edit restates the first due date of the remainder: bring it back to the start of the contract.
	const elapsed = monthsBetween(contracted.firstDueDate, active.firstDueDate);
	return {
		...active,
		firstDueDate:
			shiftMonths(contracted.firstDueDate, elapsed) === active.firstDueDate
				? contracted.firstDueDate
				: shiftMonths(active.firstDueDate, -elapsed),
		graceMonths: 0,
		...(active.amortization === "MANUAL" && {
			manualSchedule: [
				...(contracted.manualSchedule ?? []).slice(0, paidInstallments),
				...manualScheduleRows(open),
			],
		}),
		principalAmount: roundMoney(
			contracted.principalAmount +
				financedChargesTotal(contracted.charges) -
				financedChargesTotal(active.charges),
			active.currency,
		),
		startDate: contracted.startDate,
		totalInstallments,
	};
}
const monthsBetween = (from: string, through: string) => Math.round(civilDays(from, through) / (365.25 / 12));
/**
 * Terms of what is still due for a contract edited through `editableLoanTerms`: the settled installments and
 * the principal already repaid come from the payments and are discounted from the contract.
 */
export function remainingLoanTerms(book: LoanContractBook, terms: LoanContractTerms): LoanContractTerms {
	if (!loanContractStarted(book)) return terms;
	const open = outstandingLoanSchedule(book);
	const next = open[0];
	if (!next) return terms;
	const { paidInstallments } = loanContractSummary(book);
	const totalInstallments = terms.totalInstallments - paidInstallments;
	if (totalInstallments < 1)
		throw new Error("Número de parcelas deve ser maior que o de parcelas já pagas");
	const shown = editableLoanTerms(book);
	return {
		...terms,
		firstDueDate:
			terms.firstDueDate === shown.firstDueDate
				? next.dueDate
				: shiftMonths(terms.firstDueDate, monthsBetween(shown.firstDueDate, next.dueDate)),
		...(terms.amortization === "MANUAL" && {
			manualSchedule: terms.manualSchedule?.slice(paidInstallments),
		}),
		principalAmount: roundMoney(
			open.reduce((sum, row) => sum + row.principal, 0) - financedChargesTotal(terms.charges),
			terms.currency,
		),
		startDate: book.receipts.length
			? shiftMonths(next.dueDate, -1)
			: activeLoanVersion(book).terms.startDate,
		totalInstallments,
	};
}
/**
 * Conditions a bank contract confirmed, which an edit to a synced loan cannot change: principal (the total
 * financed, so embedded financed charges subtract from it), installments, amortization, dates, rate and
 * manual schedule. Returns the blocked field's label, or null when they all stay as confirmed.
 */
export function bankLoanLockedFieldChange(book: LoanContractBook, terms: LoanContractTerms): string | null {
	const active = activeLoanVersion(book).terms;
	const open = outstandingLoanSchedule(book);
	if (terms.currency !== active.currency) return "moeda";
	if (terms.amortization !== active.amortization) return "amortização";
	if (canonicalJson(terms.rate) !== canonicalJson(active.rate)) return "juros e correção";
	const openPrincipal = roundMoney(
		open.reduce((sum, row) => sum + row.principal, 0),
		active.currency,
	);
	if (Math.abs(terms.principalAmount + financedChargesTotal(terms.charges) - openPrincipal) > 0.005)
		return "principal";
	if (terms.totalInstallments !== open.length) return "número de parcelas";
	const firstDueDate = open[0]?.dueDate ?? active.firstDueDate;
	if (terms.firstDueDate !== firstDueDate) return "primeiro vencimento";
	const startDate = book.receipts.length && open[0] ? shiftMonths(open[0].dueDate, -1) : active.startDate;
	if (terms.startDate !== startDate) return "início";
	if (
		active.amortization === "MANUAL" &&
		canonicalJson(terms.manualSchedule) !== canonicalJson(manualScheduleRows(open))
	)
		return "cronograma manual";
	return null;
}
/** Whether a synced contract edit changes a field the bank did not confirm. */
export function bankLoanEditableTermsChanged(book: LoanContractBook, terms: LoanContractTerms): boolean {
	const active = activeLoanVersion(book).terms;
	const editable = (row: LoanContractTerms) =>
		canonicalJson({
			charges: row.charges,
			dayCount: row.dayCount,
			discount: row.discount,
			graceInterest: row.graceInterest,
			graceMonths: row.graceMonths,
			lateFinePercent: row.lateFinePercent,
			lateMonthlyPercent: row.lateMonthlyPercent,
			workingDueDate: row.workingDueDate,
		});
	return editable(active) !== editable(terms);
}
/**
 * Corrects the contract's conditions in place, without recording another version. Rules only change by
 * renegotiation or portability; this fixes a mistaken entry or adjusts what is still due, effective today.
 */
export function editLoanContractTerms(
	book: LoanContractBook,
	terms: LoanContractTerms,
	effectiveDate: string,
	reference?: LoanReference,
): LoanContractBook {
	civilDate(effectiveDate);
	if (book.successorLoanId) throw new Error("Contrato substituído não pode ser alterado");
	const next = structuredClone(book);
	const active = activeLoanVersion(next);
	const revision = book.revision + 1;
	const schedule = buildContractSchedule(terms, revision, reference);
	const open = outstandingLoanSchedule(book);
	const settled = Math.max(0, installmentsBeforeTerms(book) + active.terms.totalInstallments - open.length);
	for (const version of next.versions.slice(0, -1))
		version.terms = carryLoanRuleTerms(version.terms, terms);
	active.effectiveDate = effectiveDate;
	active.reason = "EDIT";
	active.revision = revision;
	active.schedule = schedule.map(row => ({ ...row, id: `${revision}:${row.number}` }));
	active.settledInstallments = settled;
	active.terms = structuredClone(terms);
	active.termsEdited = true;
	next.revision = revision;
	return next;
}
/** Installments settled before the current terms, which count only the ones that were still due when edited. */
function installmentsBeforeTerms(book: LoanContractBook): number {
	let settled = 0;
	for (const [index, version] of book.versions.entries()) {
		if (version.settledInstallments !== undefined) {
			settled = version.settledInstallments;
			continue;
		}
		const previous = book.versions[index - 1];
		if (
			previous &&
			version.reason === "EDIT" &&
			!version.receiptId &&
			// A schedule aligned to the bank keeps the terms and the original numbering.
			version.schedule[0]?.number === 1 &&
			version.schedule.length === version.terms.totalInstallments
		)
			settled +=
				previous.terms.totalInstallments -
				previous.schedule.filter(row => row.principal || row.interest || row.charges).length;
	}
	return settled;
}
/**
 * What the contract costs its holder in total: net payments made (reversals cancel, the REFINANCE
 * settlement is excluded because its successor carries that balance) plus the schedule still due.
 * Paying an installment on time moves value from "due" to "paid" and leaves this unchanged, except for the
 * fraction of a cent between the amount debited and the lender's unrounded installment; discounted
 * advances, payoffs, reversals and edited terms change it.
 */
export function loanContractCost(book: LoanContractBook): number {
	const summary = loanContractSummary(book);
	return roundMoney(summary.totalPaid + summary.remainingTotal, activeLoanVersion(book).terms.currency);
}
/** Receipt counts never stand in for settled installments (one receipt may settle several). */
export function loanContractSummary(book: LoanContractBook) {
	const terms = activeLoanVersion(book).terms;
	const totalInstallments = installmentsBeforeTerms(book) + terms.totalInstallments;
	const rows = outstandingLoanSchedule(book);
	return {
		installmentAmount: rows[0]
			? roundMoney(rows[0].principal + rows[0].interest + rows[0].charges, terms.currency)
			: 0,
		paidInstallments: Math.max(0, totalInstallments - rows.length),
		remainingInstallments: rows.length,
		remainingPrincipal: roundMoney(
			rows.reduce((sum, row) => sum + row.principal, 0),
			terms.currency,
		),
		remainingTotal: loanScheduleTotal(rows, terms),
		totalInstallments,
		totalPaid: roundMoney(
			book.receipts.filter(row => row.kind !== "REFINANCE").reduce((sum, row) => sum + row.amount, 0),
			terms.currency,
		),
	};
}
