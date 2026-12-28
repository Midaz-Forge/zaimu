import { expect, test } from "bun:test";
import { LuArrowDownLeft, LuArrowLeftRight, LuCreditCard, LuPiggyBank, LuStore } from "react-icons/lu";
import { getTransactionTypeIcon } from "./transaction-type-icon";

test("only transfers into a savings account use the piggy bank", () => {
	const icon = (destinationAccountType: "CHECKING" | "SAVINGS", type: "INCOME" | "TRANSFER") =>
		getTransactionTypeIcon({ destinationAccountType, source: "FINANCIAL_ACCOUNT" }, type);
	expect(icon("SAVINGS", "TRANSFER")).toBe(LuPiggyBank);
	expect(icon("CHECKING", "TRANSFER")).toBe(LuArrowLeftRight);
	expect(icon("SAVINGS", "INCOME")).toBe(LuArrowDownLeft);
});

test("purchases show how they were paid: card or store credit", () => {
	expect(getTransactionTypeIcon({ source: "CREDIT_CARD" }, "EXPENSE")).toBe(LuCreditCard);
	expect(getTransactionTypeIcon({ source: "LOAN" }, "EXPENSE")).toBe(LuStore);
});
