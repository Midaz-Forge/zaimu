import { roundMoney } from "./money";
import type { RecurrenceDefinition } from "./recurrence";

export function isCashFlowRecurrence(recurrence: Pick<RecurrenceDefinition, "movement">) {
	return recurrence.movement !== "CARD_PURCHASE" && recurrence.movement !== "TRANSFER";
}

export function dashboardCardForecasts(
	statements: Array<{ balanceAmount: number; creditCardId: string; dueDate: string; id: string }>,
	cards: Array<{ id: string; name: string | null; institutionName: string | null }>,
	today: string,
) {
	const cardsById = new Map(cards.map(card => [card.id, card]));
	return statements.flatMap(statement => {
		const card = cardsById.get(statement.creditCardId);
		const date = statement.dueDate.slice(0, 10);
		if (!card || date <= today || statement.balanceAmount <= 0) return [];
		return [
			{
				amount: statement.balanceAmount,
				date,
				direction: "EXPENSE" as const,
				id: `statement-${statement.id}`,
				name: card.name?.trim() || card.institutionName || "Cartão de crédito",
				sourceId: card.id,
				type: "CARD" as const,
			},
		];
	});
}

export interface PayrollLoanPayment {
	id: string;
	loanId: string;
	recurrenceId?: string | null;
	installmentNumber?: number | null;
	dueDate: string | Date;
	totalPaid: number;
}
const calendarDate = (value: string | Date) =>
	(typeof value === "string" ? value : value.toISOString()).slice(0, 10);

/**
 * A payroll loan pays one outstanding installment per income occurrence, in schedule order.
 * Each payment goes to the occurrence with the same index; occurrences beyond the installments
 * and installments beyond the occurrences stay unmatched.
 */
export function planPayrollDeductions<
	T extends Pick<PayrollLoanPayment, "id" | "loanId" | "dueDate" | "installmentNumber">,
>(payments: readonly T[], occurrenceDates: readonly string[]) {
	const assigned = new Map<string, T[]>();
	const assignedIds = new Set<string>();
	for (const loanPayments of Map.groupBy(payments, payment => payment.loanId).values()) {
		const ordered = [...loanPayments].sort(
			(left, right) =>
				(left.installmentNumber ?? 0) - (right.installmentNumber ?? 0) ||
				calendarDate(left.dueDate).localeCompare(calendarDate(right.dueDate)) ||
				left.id.localeCompare(right.id),
		);
		for (let index = 0; index < occurrenceDates.length && index < ordered.length; index++) {
			const payment = ordered[index]!;
			const date = occurrenceDates[index]!;
			assignedIds.add(payment.id);
			const rows = assigned.get(date);
			if (rows) rows.push(payment);
			else assigned.set(date, [payment]);
		}
	}
	return { assigned, assignedIds };
}

/** Payroll deductions reduce the income recurrence; a larger deduction flips the row to an expense. */
export function recurrenceForecastAmount(
	direction: "INCOME" | "EXPENSE",
	amount: number,
	deductions: readonly number[],
	currency = "BRL",
) {
	if (direction !== "INCOME" || !deductions.length) return { amount, direction };
	const net = roundMoney(amount - deductions.reduce((sum, value) => sum + value, 0), currency);
	return net < 0 ? { amount: -net, direction: "EXPENSE" as const } : { amount: net, direction };
}

/** One upcoming recurrence occurrence: subtract each linked loan's next installment and report what it consumed. */
export function netPayrollRecurrenceForecast<
	T extends Pick<PayrollLoanPayment, "id" | "loanId" | "dueDate" | "installmentNumber">,
>(
	direction: "INCOME" | "EXPENSE",
	amount: number,
	linkedPayments: readonly T[],
	occurrenceDate: string,
	convertPayment: (payment: T) => number,
	currency = "BRL",
) {
	if (direction !== "INCOME") return { amount, assignedIds: new Set<string>(), direction };
	const plan = planPayrollDeductions(linkedPayments, [occurrenceDate]);
	const deductions = plan.assigned.get(occurrenceDate) ?? [];
	return {
		...recurrenceForecastAmount(
			direction,
			amount,
			deductions.map(payment => convertPayment(payment)),
			currency,
		),
		assignedIds: plan.assignedIds,
	};
}
