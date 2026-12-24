import type { MonthlyBudget } from "../monthly-budget-service";
import type { Recurrence } from "../recurrence";
import { VIEW_HEADER } from "../view-scope";
import client from "./client-api";
import type { Transaction } from "./domain";

/**
 * Scoped lists follow the view chosen on screen, so a form creating a record for another owner asks for
 * that owner's view explicitly. The answer also carries the user's own rows: narrow it with `rowsOwnedBy`.
 */
const list = async <T>(url: string, ownerId: string) =>
	(await client<T[]>({ headers: { [VIEW_HEADER]: `user:${ownerId}` }, method: "GET", url })).data;

export const ownerView = {
	budgets: (ownerId: string) => list<MonthlyBudget>("/monthly-budgets/", ownerId),
	recurrences: (ownerId: string) => list<Recurrence>("/recurring/", ownerId),
	transactions: (ownerId: string) => list<Transaction>("/transactions/", ownerId),
};
