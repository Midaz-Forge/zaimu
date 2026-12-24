import { mergeBudgetGroup } from "@zaimu/finance/monthly-budget";
import type { ReactNode } from "react";
import { PreferredMoneyAmount } from "@/components/currency/PreferredMoneyAmount";
import { AuroraTile } from "@/components/ui/GlassDialog";
import type { MonthlyBudget } from "@/lib/monthly-budget-service";
import { cn } from "@/lib/utils";
import { budgetCategoryLabel, budgetSources } from "./budget-display";
import { BudgetItemShell } from "./BudgetItemShell";

/** Plans of the same category shown as one budget: their total, followed by each of them. */
export function BudgetGroup({
	children,
	index,
	items,
	nested,
}: {
	children: ReactNode;
	/** Position in its list, which staggers the entrance. */
	index: number;
	items: MonthlyBudget[];
	nested: boolean;
}) {
	const total = mergeBudgetGroup(items);
	const source = budgetSources[total.source];
	// Named categories are told apart by name, which the members of the group share.
	const title =
		total.name && ["CUSTOM", "RESERVE", "UNCATEGORIZED"].includes(total.source)
			? total.name
			: budgetCategoryLabel(total);
	return (
		<li
			className={cn(
				"min-w-0",
				nested
					? "not-first:border-t not-first:border-white/6"
					: "[animation:zgRise_.3s_ease_backwards]",
			)}
			style={nested ? undefined : { animationDelay: `${Math.min(index, 8) * 0.04}s` }}
		>
			<BudgetItemShell nested={nested}>
				<div
					className={cn(
						"flex items-center gap-3 border-b border-white/7",
						nested ? "p-3 sm:px-4" : "p-3.5 sm:px-[18px] sm:py-4",
					)}
				>
					<AuroraTile className="rounded-[13px]!" size={40}>
						<source.icon className="size-[17px]" />
					</AuroraTile>
					<div className="min-w-0 flex-1">
						<h3 className="m-0 text-[15px] font-bold [overflow-wrap:anywhere] text-[#f4f4f8] sm:text-base">
							{title}
						</h3>
						<p className="m-0 mt-0.5 text-xs text-[#8b8b9e]">{items.length} planejamentos</p>
					</div>
					<div className="text-right">
						<p className="m-0 text-[15px] font-extrabold whitespace-nowrap text-[#f4f4f8] tabular-nums sm:text-[17px]">
							<PreferredMoneyAmount
								values={[{ amount: total.amount, currency: total.currency }]}
							/>
						</p>
						<p className="m-0 mt-0.5 text-xs text-[#8b8b9e]">por mês</p>
					</div>
				</div>
				<ul aria-label={`Planejamentos de ${title}`} className="m-0 list-none p-0">
					{children}
				</ul>
			</BudgetItemShell>
		</li>
	);
}
