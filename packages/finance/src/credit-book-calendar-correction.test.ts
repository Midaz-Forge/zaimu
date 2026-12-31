import { expect, test } from "bun:test";
import { correctBookCalendar, type CreditBook, ensureBookStatement, newBookPurchase } from "./credit-book";
import { calendarCycles, previewCalendarTransition } from "./credit-card";

function fixture(): CreditBook {
	return {
		card: {
			dueDay: 17,
			id: "card",
			ignoreStatementsBefore: null,
			institutionId: null,
			statementDay: 10,
			userId: "owner",
			workingDueDate: false,
		},
		charges: [],
		installments: [],
		payments: [],
		purchases: [],
		refunds: [],
		statements: [],
	};
}

test("correction of unused card clears projections and history", () => {
	const book = fixture();
	book.card.calendarHistory = [
		previewCalendarTransition(
			{ dueDay: 17, statementDay: 10 },
			{ dueDay: 24, statementDay: 15 },
			"2024-10-02",
		),
	];
	ensureBookStatement(book, "2026-12-01");
	correctBookCalendar(
		book,
		{ dueDay: 17, statementDay: 10, workingDueDate: false },
		{ dueDay: 24, statementDay: 15 },
		"2026-12-01",
	);
	expect(book.card).toMatchObject({ calendarHistory: null, dueDay: 24, statementDay: 15 });
	expect(book.statements).toEqual([]);
});

test("correction keeps recorded cycles, links and updates only future nominal cycles", () => {
	const book = fixture();
	const purchase = newBookPurchase(book, {
		description: "Compra",
		installmentStatementDates: [
			{ dueDate: "2026-12-17", statementDate: "2026-12-10" },
			{ dueDate: "2027-01-17", statementDate: "2027-01-10" },
			{ dueDate: "2027-02-17", statementDate: "2027-02-10" },
		],
		installments: 3,
		purchaseDate: "2026-12-01",
		totalAmount: 90,
	});
	const statementIds = book.statements.map(statement => statement.id);
	const links = book.installments.map(installment => installment.statementId);
	correctBookCalendar(
		book,
		{ dueDay: 17, statementDay: 10, workingDueDate: false },
		{ dueDay: 24, statementDay: 15 },
		"2026-12-01",
	);
	expect(book.card.calendarHistory).toBeUndefined();
	expect(book.card).toMatchObject({ dueDay: 24, statementDay: 15 });
	expect(book.statements.map(statement => statement.id)).toEqual(statementIds);
	expect(book.installments.map(installment => installment.statementId)).toEqual(links);
	expect(book.statements.find(statement => statement.statementDate === "2026-12-10")?.dueDate).toBe(
		"2026-12-24",
	);
	expect(purchase.installmentStatementDates?.map(dates => dates?.dueDate)).toEqual([
		"2026-12-24",
		"2027-01-24",
		"2027-02-24",
	]);
	expect(calendarCycles(book.card, "2027-01-01", "2027-03-31")).toEqual([
		{ dueDate: "2027-01-24", statementDate: "2027-01-15" },
		{ dueDate: "2027-02-24", statementDate: "2027-02-15" },
		{ dueDate: "2027-03-24", statementDate: "2027-03-15" },
	]);
});

test("correction rewrites only the active calendar period and moves an unconfirmed anchor", () => {
	const book = fixture();
	newBookPurchase(book, {
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-11-01",
		totalAmount: 10,
	});
	book.card.statementDay = 20;
	book.card.dueDay = 27;
	book.card.calendarHistory = [
		{
			dueDay: 17,
			effectiveDate: "0001-01-01",
			firstDueDate: "0001-01-01",
			firstStatementDate: "0001-01-01",
			installmentMode: "PER_MONTH",
			statementDay: 10,
			transitionMode: "NEXT_CYCLE",
			workingDueDate: false,
		},
		previewCalendarTransition(
			{ dueDay: 17, statementDay: 10 },
			{ dueDay: 27, statementDay: 20 },
			"2026-12-05",
		),
	];
	correctBookCalendar(
		book,
		{ dueDay: 27, statementDay: 20, workingDueDate: false },
		{ dueDay: 29, statementDay: 22 },
		"2026-12-01",
	);
	expect(book.card.calendarHistory).toHaveLength(2);
	expect(book.card.calendarHistory?.[0]).toMatchObject({ dueDay: 17, statementDay: 10 });
	expect(book.card.calendarHistory?.[1]).toMatchObject({
		dueDay: 29,
		firstDueDate: "2026-12-29",
		firstStatementDate: "2026-12-22",
		statementDay: 22,
	});
});

test("correction keeps a confirmed future anchor", () => {
	const book = fixture();
	newBookPurchase(book, {
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-11-01",
		totalAmount: 10,
	});
	book.card.statementDay = 20;
	book.card.dueDay = 27;
	book.card.calendarHistory = [
		previewCalendarTransition(
			{ dueDay: 17, statementDay: 10 },
			{ dueDay: 27, statementDay: 20 },
			"2026-12-05",
		),
	];
	ensureBookStatement(book, "2027-01-20", {
		dueDate: "2027-01-27",
		statementDate: "2027-01-20",
	});
	correctBookCalendar(
		book,
		{ dueDay: 27, statementDay: 20, workingDueDate: false },
		{ dueDay: 29, statementDay: 22 },
		"2026-12-01",
	);
	expect(book.card.calendarHistory?.[0]).toMatchObject({
		dueDay: 29,
		firstDueDate: "2027-01-29",
		firstStatementDate: "2027-01-20",
		statementDay: 22,
	});
});

test("correction rejects invalid days", () => {
	const book = fixture();
	expect(() =>
		correctBookCalendar(
			book,
			{ dueDay: 17, statementDay: 10, workingDueDate: false },
			{ dueDay: 32, statementDay: 15 },
		),
	).toThrow("Calendário do cartão inválido");
});
