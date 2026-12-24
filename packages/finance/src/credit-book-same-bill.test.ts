import { expect, test } from "bun:test";
import {
	changeBookCalendar,
	type CreditBook,
	ensureBookStatement,
	newBookPurchase,
	projectedStatementDates,
	synchronizeImportedStatementDates,
} from "./credit-book";
import { previewCalendarTransition } from "./credit-card";

function fixture(): CreditBook {
	return {
		card: {
			dueDay: 17,
			id: "card",
			ignoreStatementsBefore: null,
			institutionId: null,
			statementDay: 10,
			userId: "owner",
			workingDueDate: true,
		},
		charges: [],
		installments: [],
		payments: [],
		purchases: [],
		refunds: [],
		statements: [],
	};
}

const change = (book: CreditBook) =>
	changeBookCalendar(
		book,
		{ dueDay: 17, statementDay: 10, workingDueDate: true },
		previewCalendarTransition(
			book.card,
			{ dueDay: 3, statementDay: 27, workingDueDate: true },
			"2026-12-24",
			"EXTRA_CYCLE",
			"PER_CYCLE",
		),
	);

const december = { dueDate: "2027-01-04", statementDate: "2026-12-27" };
const projected = { dueDate: "2027-01-03", statementDate: "2026-12-26" };

test("changing the days of a card with nothing booked corrects them without a transition", () => {
	const book = fixture();
	ensureBookStatement(book, "2026-12-01");
	change(book);
	expect(book.card).toMatchObject({ calendarHistory: null, dueDay: 3, statementDay: 27 });
	expect(book.statements).toEqual([]);
});

test("changing the days of a card with purchases records the transition", () => {
	const book = fixture();
	newBookPurchase(book, {
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-12-01",
		totalAmount: 10,
	});
	change(book);
	expect(book.card.calendarHistory).toHaveLength(2);
});

test("a projection a day away from a registered bill joins it", () => {
	const book = fixture();
	const statement = ensureBookStatement(book, december.statementDate, december);
	expect(ensureBookStatement(book, "2026-12-11", projected)).toBe(statement);
	expect(projectedStatementDates(book, projected)).toEqual(december);
	expect(book.statements).toHaveLength(1);
});

test("the bank closing moves a projected bill instead of adding another", () => {
	const book = fixture();
	const statement = ensureBookStatement(book, projected.statementDate, projected);
	expect(synchronizeImportedStatementDates(book, december)).toBe(statement);
	expect(statement).toMatchObject(december);
	expect(book.statements).toHaveLength(1);
});

test("an unbilled projection follows the configured calendar", () => {
	const book = fixture();
	newBookPurchase(book, {
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-09-01",
		totalAmount: 10,
	});
	change(book);
	expect(projectedStatementDates(book, { dueDate: "2027-02-03", statementDate: "2027-01-26" })).toEqual({
		dueDate: "2027-02-03",
		statementDate: "2027-01-27",
	});
});
