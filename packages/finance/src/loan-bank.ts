import { civilDays, shiftMonths } from "./financial-indicators";
import {
	activeLoanVersion,
	type ContractInstallment,
	correctLoanReceiptAmount,
	type LoanAllocation,
	type LoanContractBook,
	type LoanReceipt,
	outstandingLoanSchedule,
} from "./loan-contract";
import { fromMinorUnits, roundMoney, toMinorUnits } from "./money";

/**
 * What a bank reports about the installments still due: amounts, never a schedule. The schedule is derived so
 * that its installment, count and principal are exactly the bank's.
 */
export interface BankScheduleInput {
	principal: number;
	currency: string;
	/** Due dates of the installments, first to last. */
	dueDates: string[];
	/** Percent per month. Only used when the bank does not report the installment, and for SAC. */
	monthlyRate: number | null;
	/** Face value of each installment; null when the bank does not report it. */
	installment: number | null;
	amortization: "PRICE" | "SAC";
	/** Number of the first installment in the contract. */
	firstNumber?: number;
	/** Months between two installments. */
	months?: number;
}

const presentValue = (installment: number, count: number, rate: number) =>
	rate === 0 ? installment * count : (installment * (1 - (1 + rate) ** -count)) / rate;

/** Rate per period for which `count` installments are worth `principal`; null when they do not even repay it. */
export function impliedLoanRate(principal: number, installment: number, count: number): number | null {
	// Cent rounding of an interest-free installment may fall marginally short of the principal.
	if (installment * count < principal - count * 0.01) return null;
	if (installment * count <= principal) return 0;
	let low = 0;
	let high = 1;
	while (presentValue(installment, count, high) > principal) {
		high *= 2;
		if (high > 1024) return null;
	}
	for (let step = 0; step < 100; step++) {
		const middle = (low + high) / 2;
		if (presentValue(installment, count, middle) > principal) low = middle;
		else high = middle;
	}
	return (low + high) / 2;
}

/** Null when the bank's numbers contradict each other or are not enough to know the installments. */
export function bankLoanSchedule(input: BankScheduleInput): ContractInstallment[] | null {
	const { currency, dueDates } = input;
	const count = dueDates.length;
	const units = (amount: number) => toMinorUnits(roundMoney(amount, currency), currency);
	if (!count || !(input.principal > 0)) return null;
	const months = input.months ?? 1;
	const quoted = input.monthlyRate === null ? null : (1 + input.monthlyRate / 100) ** months - 1;
	const sac = input.amortization === "SAC";
	let rate = quoted;
	let installment = input.installment;
	if (!sac) {
		if (installment) rate = impliedLoanRate(input.principal, installment, count);
		else if (rate !== null)
			installment = rate
				? (input.principal * rate) / (1 - (1 + rate) ** -count)
				: input.principal / count;
	}
	if (rate === null || (!sac && !installment)) return null;
	let balance = units(input.principal);
	const face = sac ? 0 : units(installment!);
	const share = Math.floor(balance / count);
	const remainder = balance % count;
	const first = input.firstNumber ?? 1;
	return dueDates.map((dueDate, index) => {
		const last = index === count - 1;
		let interest = Math.round(balance * rate);
		const principal = last
			? balance
			: sac
				? share + (index < remainder ? 1 : 0)
				: Math.min(balance, Math.max(0, face - interest));
		// The rounding left over the term is absorbed by the last interest, not by the installment.
		if (!sac) interest = Math.max(0, face - principal);
		balance -= principal;
		return {
			balance: fromMinorUnits(balance, currency),
			charges: 0,
			dueDate,
			id: `1:${first + index}`,
			interest: fromMinorUnits(interest, currency),
			number: first + index,
			principal: fromMinorUnits(principal, currency),
		};
	});
}

/** Regular due dates: whole months when `months` is known, otherwise spread evenly up to the last one. */
export function bankDueDates(
	first: string,
	count: number,
	months: number | null,
	last?: string | null,
): string[] {
	if (months) return Array.from({ length: count }, (_, index) => shiftMonths(first, index * months));
	const span = last && last > first ? civilDays(first, last) : 0;
	const start = Date.parse(`${first}T12:00:00Z`);
	return Array.from({ length: count }, (_, index) =>
		new Date(start + Math.round(count > 1 ? (span * index) / (count - 1) : 0) * 86400000)
			.toISOString()
			.slice(0, 10),
	);
}

const nominal = (row: ContractInstallment) => row.principal + row.interest + row.charges;

function pushVersion(
	book: LoanContractBook,
	date: string,
	schedule: ContractInstallment[],
	receiptId?: string,
	reason: "EDIT" | "PORTABILITY" = "EDIT",
) {
	const active = activeLoanVersion(book);
	book.revision++;
	book.versions.push({
		// A payment the bank reports late may precede operations already in the book; versions stay in order.
		effectiveDate: date > active.effectiveDate ? date : active.effectiveDate,
		reason,
		...(receiptId && { receiptId }),
		revision: book.revision,
		schedule: schedule.map(row => ({ ...row, id: `${book.revision}:${row.number}` })),
		terms: structuredClone(active.terms),
	});
}

export interface BankPaymentInput extends Pick<
	LoanReceipt,
	"id" | "date" | "amount" | "accountId" | "accountCurrency" | "accountAmount" | "transactionId"
> {
	/** Installments the bank says this payment settled. */
	installments: number;
	/**
	 * The bank debits some installments in more than one release (a partial payroll deduction, then the rest with
	 * late charges). A payment short of an installment then leaves the remainder due instead of becoming a discount.
	 */
	allowPartial?: boolean;
}

/** Splits a partial payment across an installment's components in proportion to what it still owes. */
function partialAllocation(row: ContractInstallment, amount: number, currency: string): LoanAllocation {
	const total = roundMoney(nominal(row), currency);
	const share = (part: number) => roundMoney((amount * part) / total, currency);
	let charges = Math.min(row.charges, share(row.charges));
	let interest = Math.min(row.interest, share(row.interest));
	let principal = roundMoney(amount - charges - interest);
	if (principal > row.principal) {
		principal = row.principal;
		interest = roundMoney(amount - charges - principal);
		if (interest > row.interest) {
			interest = row.interest;
			charges = roundMoney(amount - principal - interest);
		}
	}
	return {
		charges: Math.max(0, charges),
		discount: 0,
		installmentId: row.id,
		interest: Math.max(0, interest),
		principal: Math.max(0, principal),
	};
}

/**
 * Records a payment the bank confirmed. Normally the bank decided which installments it settled and the difference
 * to their face value is a discount or a late charge; with `allowPartial`, a payment that does not reach an
 * installment pays part of it and leaves the remainder due for the next release.
 */
export function settleBankPayment(book: LoanContractBook, input: BankPaymentInput): LoanContractBook {
	if (book.successorLoanId) throw new Error("Contrato já substituído por outro");
	if (book.receipts.some(row => row.id === input.id)) throw new Error("Pagamento já registrado");
	const { currency } = activeLoanVersion(book).terms;
	const rows = outstandingLoanSchedule(book);
	if (!rows.length) throw new Error("Empréstimo quitado");
	const amount = roundMoney(input.amount, currency);
	let count = Math.min(rows.length, Math.max(0, input.installments));
	const total = (length: number) => rows.slice(0, length).reduce((sum, row) => sum + nominal(row), 0);
	// Banks may list a payoff under a single installment: it covers every one its amount pays for.
	while (count > 0 && count < rows.length && amount >= total(count + 1) * 0.98) count++;
	const settled = rows.slice(0, count);
	const difference = roundMoney(amount - total(count), currency);
	let allocations: LoanAllocation[];
	let lateCharges = 0;
	if (input.allowPartial && difference < 0) {
		// Pay installments in order until the money runs out; the last one touched stays open.
		let remaining = amount;
		allocations = [];
		for (const row of settled) {
			const due = roundMoney(nominal(row), currency);
			if (remaining >= due) {
				allocations.push({
					charges: row.charges,
					discount: 0,
					installmentId: row.id,
					interest: row.interest,
					principal: row.principal,
				});
				remaining = roundMoney(remaining - due);
				continue;
			}
			if (remaining > 0) allocations.push(partialAllocation(row, remaining, currency));
			remaining = 0;
			break;
		}
	} else {
		allocations = settled.map((row, index) => ({
			charges: row.charges,
			discount: index === 0 ? Math.max(0, -difference) : 0,
			installmentId: row.id,
			interest: row.interest,
			principal: row.principal,
		}));
		lateCharges = Math.max(0, difference);
	}
	const next = structuredClone(book);
	const { allowPartial: _, installments: __, ...receipt } = input;
	const entry: LoanReceipt = {
		...receipt,
		allocations,
		amount,
		kind: "PAYMENT",
		lateCharges,
	};
	next.receipts.push(entry);
	const open = outstandingLoanSchedule(next);
	if (!open.length && rows.length > 1) entry.kind = "PAYOFF";
	pushVersion(next, input.date, open, input.id);
	return next;
}

/**
 * Makes a payment already registered cost what the bank debited; the installments it settled stay settled. Equal to
 * the contract's `installment`, the whole amount is principal and interest; otherwise the excess is a late charge and
 * the shortfall a discount. Returns the same book when nothing changes.
 */
export function confirmReceiptDebit(
	book: LoanContractBook,
	receiptId: string,
	input: { amount: number; accountAmount: number | null; installment: number | null },
): LoanContractBook {
	const { currency } = activeLoanVersion(book).terms;
	const amount = roundMoney(input.amount, currency);
	const current = book.receipts.find(row => row.id === receiptId);
	if (!current) return book;
	if (current.kind !== "PAYMENT" || current.allocations.some(row => row.discount))
		return current.amount === amount
			? book
			: correctLoanReceiptAmount(book, receiptId, { accountAmount: input.accountAmount, amount });
	const extra = roundMoney(
		amount -
			current.allocations.reduce((sum, row) => sum + row.principal + row.interest + row.charges, 0),
		currency,
	);
	const late = Math.max(0, extra);
	if (current.amount === amount && !late) return book;
	const regular =
		late > 0 &&
		current.allocations.length === 1 &&
		input.installment !== null &&
		amount === roundMoney(input.installment, currency);
	if (current.amount === amount && !regular) return book;
	const next = structuredClone(book);
	const receipt = next.receipts.find(row => row.id === receiptId)!;
	const [first] = receipt.allocations;
	receipt.accountAmount = input.accountAmount;
	receipt.amount = amount;
	receipt.lateCharges = regular ? 0 : late;
	if (first && regular) first.interest = roundMoney(first.interest + late, currency);
	if (first && extra < 0) first.discount = -extra;
	return next;
}

/** Replaces the installments still due with the bank's; payments and the other terms stay as they are. */
export function alignLoanSchedule(
	book: LoanContractBook,
	schedule: ContractInstallment[],
	date: string,
	/** Installment the schedule was built from; replaces the lender's quote the contract kept. */
	installment?: number | null,
): LoanContractBook {
	const next = structuredClone(book);
	pushVersion(next, date, schedule);
	const { terms } = activeLoanVersion(next);
	if (installment && terms.nominalInstallment !== undefined) terms.nominalInstallment = installment;
	return next;
}

/**
 * Ends a contract the bank reports as closed without saying how much was paid for it: the debt leaves the
 * books, and no payment is invented.
 */
export function closeLoanContract(
	book: LoanContractBook,
	input: { id: string; date: string; successorId?: string },
): LoanContractBook {
	const rows = outstandingLoanSchedule(book);
	const next = structuredClone(book);
	if (rows.length) {
		const { currency } = activeLoanVersion(book).terms;
		next.receipts.push({
			accountAmount: null,
			accountCurrency: null,
			accountId: null,
			allocations: rows.map(row => ({
				charges: row.charges,
				discount: roundMoney(row.interest + row.charges, currency),
				installmentId: row.id,
				interest: row.interest,
				principal: row.principal,
			})),
			amount: roundMoney(
				rows.reduce((sum, row) => sum + row.principal, 0),
				currency,
			),
			date: input.date,
			id: input.id,
			kind: "REFINANCE",
			lateCharges: 0,
		});
		pushVersion(next, input.date, [], input.id, input.successorId ? "PORTABILITY" : "EDIT");
	}
	if (input.successorId) next.successorLoanId = input.successorId;
	return next;
}

/** Joins two contracts already registered: `source` was ported to `successor`. */
export function linkLoanSuccessor(
	source: LoanContractBook,
	successor: LoanContractBook,
	receiptId: string,
): { source: LoanContractBook; successor: LoanContractBook } {
	if (source.loanId === successor.loanId) throw new Error("Selecione outro empréstimo");
	if (source.successorLoanId) throw new Error("Este contrato já foi substituído por outro");
	if (successor.predecessorLoanId) throw new Error("O contrato novo já substitui outro empréstimo");
	if (activeLoanVersion(source).terms.currency !== activeLoanVersion(successor).terms.currency)
		throw new Error("Portabilidade exige mesma moeda");
	const date = successor.versions[0]!.terms.startDate;
	if (date < source.versions[0]!.terms.startDate)
		throw new Error("O contrato novo é anterior ao contrato substituído");
	return {
		source: closeLoanContract(source, { date, id: receiptId, successorId: successor.loanId }),
		successor: { ...structuredClone(successor), predecessorLoanId: source.loanId },
	};
}
