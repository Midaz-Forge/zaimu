import { removeRedundantStatementAmounts, setBookStatementAmount } from "@zaimu/finance/credit-book";
import { mutateCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { userFinancialDate } from "~/shared/application/financial-date";
import { closedBillTotals } from "../domain/closed-bill-totals";
import type { RemoteBill } from "../domain/remote";

/**
 * Records the bank's total, net of the refunds the bill lists, on each closed statement; a total the
 * purchases and refunds already explain is not kept. Returns whether any statement changed.
 */
export async function applyClosedBillTotals(userId: string, creditCardId: string, bills: RemoteBill[]) {
	const totals = closedBillTotals(bills, await userFinancialDate(userId));
	if (!totals.length) return false;
	return mutateCreditBook(userId, creditCardId, book => {
		const previous = new Map(book.statements.map(item => [item.id, item.manualTotalAmount ?? null]));
		for (const total of totals) {
			const statement = book.statements.find(
				item => !item.isForecast && item.statementDate === total.statementDate,
			);
			if (statement?.manualTotalAmount === total.amount) continue;
			setBookStatementAmount(book, statement?.id ?? "", total.amount, {
				dueDate: total.dueDate,
				statementDate: total.statementDate,
			});
		}
		// Same rule the save applies: a redundant total set again on every sync is not a change.
		removeRedundantStatementAmounts(book);
		return book.statements.some(
			item => (item.manualTotalAmount ?? null) !== (previous.get(item.id) ?? null),
		);
	});
}
