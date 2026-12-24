import type { CreditCardStatement } from "@/lib/api";
import type { dataService } from "@/lib/dataService";

type StatementEditor = Pick<typeof dataService.creditCards, "setStatementAmount" | "updateStatementDates">;

export async function saveStatementEdit(
	creditCards: StatementEditor,
	statement: CreditCardStatement & { isEmptyCycle?: boolean },
	{
		dueDate,
		manualTotalAmount,
		statementDate,
	}: { statementDate: string; dueDate: string; manualTotalAmount: number | null },
) {
	const { creditCardId, id } = statement;
	const previous = {
		dueDate: statement.dueDate.slice(0, 10),
		statementDate: statement.statementDate.slice(0, 10),
	};
	const dates = { dueDate, statementDate };
	if (!statement.isForecast && (statementDate !== previous.statementDate || dueDate !== previous.dueDate))
		// An empty cycle only exists on the card calendar, so it is recorded along with the new dates.
		await creditCards.updateStatementDates(
			creditCardId,
			id,
			dates,
			statement.isEmptyCycle ? previous : undefined,
		);
	// The dates also identify a statement that was just recorded under another id.
	if (manualTotalAmount !== (statement.manualTotalAmount ?? null))
		await creditCards.setStatementAmount(creditCardId, id, manualTotalAmount, dates);
}
