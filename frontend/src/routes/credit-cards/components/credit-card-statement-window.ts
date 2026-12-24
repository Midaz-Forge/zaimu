import { toCents } from "@zaimu/finance/credit-card";
import { purchaseStatementDates, statementIncludesDate } from "@zaimu/finance/credit-purchase";
import type { CreditCard, CreditCardStatement } from "@/lib/api";
import { getCreditCardStatementDisplayBalance } from "@/lib/credit-card-statement-balance";
import { getLocalDateKey, getLocalMonthKey } from "@/lib/date";

export type StatementWindowItem = CreditCardStatement & {
	/** The open statement, the one a purchase made today goes into; listed even when its total is zero. */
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

/** Recorded statements worth listing, plus the open one even when it is zero. */
export function listStatements(
	card: Parameters<typeof purchaseStatementDates>[0] & Pick<CreditCard, "id">,
	statements: CreditCardStatement[],
	today = getLocalDateKey(),
): StatementWindowItem[] {
	const active = statements.filter(hasStatementActivity);
	const cycle = purchaseStatementDates(card, today);
	// A recorded closing date can differ from the calendar's, so match like a new purchase does.
	const recorded = statements
		.toSorted((a, b) => a.statementDate.localeCompare(b.statementDate))
		.find(
			statement =>
				statement.statementDate.slice(0, 7) === cycle.statementDate.slice(0, 7) &&
				statementIncludesDate(card, statement.statementDate.slice(0, 10), today),
		);
	if (recorded)
		return hasStatementActivity(recorded) ? active : [...active, { ...recorded, isCurrentCycle: true }];
	return [
		...active,
		{
			...cycle,
			balanceAmount: 0,
			creditCardId: card.id,
			id: `empty-${card.id}-${cycle.statementDate}`,
			isCurrentCycle: true,
			isEmptyCycle: true,
			isPaid: false,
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
