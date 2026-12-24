import { createCurrencyFormatter } from "@/lib/format-currency";

export const budgetMoney = (amount: number, currency: string) =>
	createCurrencyFormatter(currency).format(amount);
