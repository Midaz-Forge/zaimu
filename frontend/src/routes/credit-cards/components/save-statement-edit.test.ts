import { describe, expect, it, mock } from "bun:test";
import { saveStatementEdit } from "./save-statement-edit";

const statement = {
	balanceAmount: 0,
	creditCardId: "card",
	dueDate: "2027-01-04",
	id: "empty-card-2026-12-27",
	isEmptyCycle: true,
	isPaid: false,
	paidAmount: 0,
	statementDate: "2026-12-27",
	totalAmount: 0,
};

function editor() {
	return { setStatementAmount: mock(async () => {}), updateStatementDates: mock(async () => {}) };
}

describe("saveStatementEdit", () => {
	it("sends the calendar cycle along when an empty cycle gets new dates", async () => {
		const creditCards = editor();
		const dates = { dueDate: "2027-01-05", statementDate: "2026-12-28" };
		await saveStatementEdit(creditCards, statement, { ...dates, manualTotalAmount: 10 });
		expect(creditCards.updateStatementDates.mock.calls as unknown[]).toEqual([
			["card", statement.id, dates, { dueDate: "2027-01-04", statementDate: "2026-12-27" }],
		]);
		expect(creditCards.setStatementAmount.mock.calls as unknown[]).toEqual([
			["card", statement.id, 10, dates],
		]);
	});

	it("writes nothing when saved unchanged", async () => {
		const creditCards = editor();
		await saveStatementEdit(creditCards, statement, {
			dueDate: statement.dueDate,
			manualTotalAmount: null,
			statementDate: statement.statementDate,
		});
		expect(creditCards.setStatementAmount).not.toHaveBeenCalled();
		expect(creditCards.updateStatementDates).not.toHaveBeenCalled();
	});
});
