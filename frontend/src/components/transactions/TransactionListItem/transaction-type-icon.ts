import type { IconType } from "react-icons";
import {
	LuArrowDownLeft,
	LuArrowLeftRight,
	LuArrowUpRight,
	LuCreditCard,
	LuPiggyBank,
	LuStore,
} from "react-icons/lu";
import type { Transaction } from "@/lib/api";

/** Tile icon of a transaction row. `displayType` is the direction seen from the account being viewed. */
export function getTransactionTypeIcon(
	transaction: Pick<Transaction, "destinationAccountType" | "source">,
	displayType: Transaction["type"],
): IconType {
	if (transaction.source === "CREDIT_CARD") return LuCreditCard;
	if (transaction.source === "LOAN") return LuStore;
	if (displayType === "INCOME") return LuArrowDownLeft;
	if (displayType === "EXPENSE") return LuArrowUpRight;
	return transaction.destinationAccountType === "SAVINGS" ? LuPiggyBank : LuArrowLeftRight;
}
