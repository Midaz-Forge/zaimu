import { expect, test } from "bun:test";
import { LuArrowDownLeft, LuArrowLeftRight, LuPiggyBank } from "react-icons/lu";
import { getTransactionTypeIcon } from "./transaction-type-icon";

test("only transfers into a savings account use the piggy bank", () => {
	const icon = (destinationAccountType: "CHECKING" | "SAVINGS", type: "INCOME" | "TRANSFER") =>
		getTransactionTypeIcon({ destinationAccountType, source: "FINANCIAL_ACCOUNT" }, type);
	expect(icon("SAVINGS", "TRANSFER")).toBe(LuPiggyBank);
	expect(icon("CHECKING", "TRANSFER")).toBe(LuArrowLeftRight);
	expect(icon("SAVINGS", "INCOME")).toBe(LuArrowDownLeft);
});
