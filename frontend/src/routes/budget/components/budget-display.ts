import type { IconType } from "react-icons";
import { LuCircleDashed, LuCreditCard, LuPiggyBank, LuStore, LuTag, LuType } from "react-icons/lu";
import { createCurrencyFormatter } from "@/lib/format-currency";
import type { MonthlyBudget } from "@/lib/monthly-budget-service";

export const budgetMoney = (amount: number, currency: string) =>
	createCurrencyFormatter(currency).format(amount);

/** Name and icon of each planning category. */
export const budgetSources: Record<MonthlyBudget["source"], { icon: IconType; label: string }> = {
	CUSTOM: { icon: LuType, label: "Título" },
	RESERVE: { icon: LuPiggyBank, label: "Reserva" },
	STATEMENTS: { icon: LuCreditCard, label: "Faturas" },
	STORE: { icon: LuStore, label: "Loja" },
	TAG: { icon: LuTag, label: "Etiqueta" },
	UNCATEGORIZED: { icon: LuCircleDashed, label: "Sem categoria" },
};
/** Order in which the form offers the categories. */
export const budgetSourceOrder = [
	"STATEMENTS",
	"TAG",
	"STORE",
	"CUSTOM",
	"RESERVE",
	"UNCATEGORIZED",
] as const;

/** "Etiqueta · Casa", "Loja · Mercado" or "Título · Academia", or only the category for the others. */
export const budgetCategoryLabel = (
	item: Pick<MonthlyBudget, "source" | "tag" | "storeName" | "matchTitle">,
) => {
	const detail = item.tag || item.storeName || item.matchTitle;
	return budgetSources[item.source].label + (detail ? ` · ${detail}` : "");
};

/** What identifies a plan on screen: its name or, without one, its category and tag. */
export const budgetLabel = (
	item: Pick<MonthlyBudget, "name" | "source" | "tag" | "storeName" | "matchTitle">,
) => item.name || budgetCategoryLabel(item);
