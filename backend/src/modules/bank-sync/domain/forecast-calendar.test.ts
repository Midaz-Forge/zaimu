import { describe, expect, test } from "bun:test";
import { comparableReadings } from "./forecast-calendar";
import { normalizeTransaction } from "./normalize";

const line = (dueDate: string, statementDate: string, changes = {}) => ({
	...normalizeTransaction(
		{
			accountId: "card",
			amount: 20,
			date: "2026-10-04",
			description: "Loja",
			id: "installment-11",
			installmentNumber: 11,
			provider: "POLP",
			purchaseDate: "2026-10-04",
			totalInstallments: 12,
		},
		true,
	),
	dueDate,
	incomplete: [],
	statementDate,
	...changes,
});

describe("comparable readings of a card line", () => {
	test("a forecast moved by the card's own rules is not a correction of the bank", () => {
		const [before, after] = comparableReadings(
			line("2027-09-06", "2027-08-29"),
			line("2027-09-07", "2027-08-29"),
		);
		expect(after).toEqual(before);
	});
	test("losing the bill says nothing about the calendar", () => {
		const [before, after] = comparableReadings(
			line("2027-09-06", "2027-08-29"),
			line("2027-09-07", "2027-08-29", { incomplete: ["calendar"] }),
		);
		expect(after).toEqual(before);
	});
	test("the bill the bank reports still corrects the forecast", () => {
		const [before, after] = comparableReadings(
			line("2027-09-06", "2027-08-29"),
			line("2027-09-07", "2027-08-29", { billId: "bill" }),
		);
		expect(after.dueDate).not.toBe(before.dueDate);
	});
	test("any other change of an unbilled line is still a correction", () => {
		const [before, after] = comparableReadings(
			line("2027-09-07", "2027-08-29"),
			line("2027-09-07", "2027-08-29", { amount: 21, incomplete: ["total"] }),
		);
		expect(after.amount).not.toBe(before.amount);
		expect(after.incomplete).toEqual(["total"]);
	});
});
