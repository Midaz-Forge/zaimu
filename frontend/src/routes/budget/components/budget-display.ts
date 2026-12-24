import type { IconType } from "react-icons";
import { LuCircleDashed, LuCreditCard, LuPiggyBank, LuStore, LuTag, LuType } from "react-icons/lu";
import type { MonthlyBudget } from "@/lib/monthly-budget-service";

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

/** What a plan matches, shown beside its category icon: the tag, the store or a title other than
 * its name, falling back to the name of the category. */
export const budgetMatchLabel = (
	item: Pick<MonthlyBudget, "name" | "source" | "tag" | "storeName" | "matchTitle">,
) => {
	const title = item.matchTitle?.trim();
	const sameAsName = title?.toLocaleLowerCase("pt-BR") === item.name.trim().toLocaleLowerCase("pt-BR");
	return item.tag || item.storeName || (!sameAsName && title) || budgetSources[item.source].label;
};

/** "Etiqueta · Casa", "Loja · Mercado" or "Título · Academia", or only the category for the others.
 * For plain text, where no icon tells the category apart. */
const budgetCategoryLabel = (item: Pick<MonthlyBudget, "source" | "tag" | "storeName" | "matchTitle">) => {
	const detail = item.tag || item.storeName || item.matchTitle;
	return budgetSources[item.source].label + (detail ? ` · ${detail}` : "");
};

/** What identifies a plan on screen: its name or, without one, its category and tag. */
export const budgetLabel = (
	item: Pick<MonthlyBudget, "name" | "source" | "tag" | "storeName" | "matchTitle">,
) => item.name || budgetCategoryLabel(item);
