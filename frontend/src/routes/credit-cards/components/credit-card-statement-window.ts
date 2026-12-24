import { calendarCycles, toCents } from "@zaimu/finance/credit-card";
import type { CreditCard, CreditCardStatement } from "@/lib/api";
import { getCreditCardStatementDisplayBalance } from "@/lib/credit-card-statement-balance";
import { getLocalDateKey, getLocalMonthKey } from "@/lib/date";

export type StatementWindowItem = CreditCardStatement & {
	/** The current month's statement, listed even when its total is zero. */
	isCurrentCycle?: boolean;
	/** Built from the card calendar because no statement is recorded for the cycle yet. */
	isEmptyCycle?: boolean;
};

/** Payments belong to the statement, so a statement with payments stays visible even without purchases. */
export function hasStatementActivity(statement: StatementWindowItem) {
	return (
		statement.isCurrentCycle === true ||
		statement.totalAmount !== 0 ||
		toCents(statement.periodPaymentAmount ?? 0) > 0 ||
		toCents(statement.scheduledPaymentAmount ?? 0) > 0
	);
}

/** Recorded statements worth listing, plus the current month's one even when it is zero. */
export function listStatements(
	card: Parameters<typeof calendarCycles>[0] & Pick<CreditCard, "id">,
	statements: CreditCardStatement[],
	currentMonth: string,
	today = getLocalDateKey(),
): StatementWindowItem[] {
	const active = statements.filter(hasStatementActivity);
	const isCurrentMonth = (statement: CreditCardStatement) =>
		getLocalMonthKey(statement.dueDate) === currentMonth;
	if (active.some(isCurrentMonth)) return active;
	const month = new Date(`${currentMonth}-01T12:00:00Z`);
	const shift = (offset: number) =>
		new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
	// A working due date can push the current cycle into the next month.
	const cycle = calendarCycles(card, `${shift(-2)}-01`, `${shift(1)}-31`).find(
		item => item.dueDate.slice(0, 7) >= currentMonth,
	);
	const recorded =
		statements.find(isCurrentMonth) ??
		statements.find(statement => statement.statementDate.slice(0, 10) === cycle?.statementDate);
	if (recorded)
		return [...active.filter(item => item.id !== recorded.id), { ...recorded, isCurrentCycle: true }];
	if (!cycle) return active;
	return [
		...active,
		{
			...cycle,
			balanceAmount: 0,
			creditCardId: card.id,
			id: `empty-${card.id}-${currentMonth}`,
			isCurrentCycle: true,
			isEmptyCycle: true,
			isPaid: cycle.statementDate <= today,
			paidAmount: 0,
			totalAmount: 0,
		},
	];
}

function isFullyScheduled(statement: StatementWindowItem) {
	const remaining = toCents(getCreditCardStatementDisplayBalance(statement));
	return remaining > 0 && toCents(statement.scheduledPaymentAmount ?? 0) >= remaining;
}

export function getSelectedStatement(
	statements: StatementWindowItem[],
	selectedId: string | null,
	currentMonth: string,
	today = getLocalDateKey(),
) {
	return (
		statements.find(statement => statement.id === selectedId) ??
		statements
			.filter(
				statement =>
					!statement.isPaid &&
					!statement.isForecast &&
					!isFullyScheduled(statement) &&
					statement.status !== "CARRIED" &&
					statement.dueDate.slice(0, 10) >= today,
			)
			.toSorted(
				(a, b) =>
					a.statementDate.localeCompare(b.statementDate) ||
					a.dueDate.localeCompare(b.dueDate) ||
					a.id.localeCompare(b.id),
			)[0] ??
		statements.find(statement => getLocalMonthKey(statement.dueDate) === currentMonth) ??
		statements[0]
	);
}

export function getFirstActiveStatementMonth(statements: CreditCardStatement[]) {
	return statements
		.filter(hasStatementActivity)
		.map(statement => getLocalMonthKey(statement.dueDate))
		.toSorted()[0];
}

export function getStatementWindowRadius(isDesktop: boolean, viewportSize: number, tabSize: number, gap = 8) {
	if (!isDesktop) return 3;
	return Math.max(1, Math.floor((viewportSize - tabSize) / (2 * (tabSize + gap)))) + 2;
}

export function getStatementWindow(
	_card: Pick<CreditCard, "id" | "dueDay" | "statementDay"> & Partial<Pick<CreditCard, "workingDueDate">>,
	statements: CreditCardStatement[],
	month: string,
	previous: number,
	next: number,
): StatementWindowItem[] {
	const visible = statements
		.filter(hasStatementActivity)
		.toSorted((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
	const currentIndex = visible.findIndex(statement => getLocalMonthKey(statement.dueDate) >= month);
	const center = currentIndex === -1 ? Math.max(0, visible.length - 1) : currentIndex;
	const start = getLocalMonthKey(visible[Math.max(0, center - previous)]?.dueDate ?? `${month}-01`);
	const end = getLocalMonthKey(
		visible[Math.min(visible.length - 1, center + next)]?.dueDate ?? `${month}-01`,
	);
	return visible.filter(
		item => getLocalMonthKey(item.dueDate) >= start && getLocalMonthKey(item.dueDate) <= end,
	);
}
