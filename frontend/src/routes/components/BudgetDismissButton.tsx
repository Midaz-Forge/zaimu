import { useMutation, useQuery } from "@tanstack/react-query";
import { budgetParent, isBudgetDismissal, sameBudgetPlan } from "@zaimu/finance/monthly-budget";
import { LuCircleOff } from "react-icons/lu";
import { isReadOnly } from "@/components/sharing";
import { ownerKey } from "@/components/sharing/ownership";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { budgetDismissal } from "@/lib/monthly-budget-dismissal";
import { type MonthlyBudget, monthlyBudgetService } from "@/lib/monthly-budget-service";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { budgetLabel } from "@/routes/budget/components/budget-display";
import { monthlyPlans } from "@/routes/budget/components/budget-plan";
import { showToast } from "@/stores";

/** Names of the plans a dismissal takes along: the ones inside it that are still expected. */
function includedNames(budgets: MonthlyBudget[], month: string, planId: string) {
	const rows = monthlyPlans(budgets, month);
	const plans = rows.map(row => row.item);
	return rows
		.filter(row => {
			if (row.adjustment && isBudgetDismissal(row.adjustment)) return false;
			const seen = new Set<string>();
			for (
				let parent = budgetParent(row.item, plans, budgets);
				parent && !seen.has(parent.id);
				parent = budgetParent(parent, plans, budgets)
			) {
				if (parent.id === planId) return true;
				seen.add(parent.id);
			}
			return false;
		})
		.map(row => budgetLabel(row.item));
}

/** Stops expecting the rest of a budget in one month. Asks first when other plans go with it. */
export function BudgetDismissButton({
	budgetId,
	iconOnly = false,
	month,
}: {
	budgetId: string;
	iconOnly?: boolean;
	month: string;
}) {
	const identity = useCacheIdentity();
	const budgets = useQuery({
		enabled: identity !== null,
		queryFn: () => monthlyBudgetService.getAll(),
		queryKey: queryKeys.budgets.list(identity!),
	});
	const budget = budgets.data?.find(row => row.id === budgetId);
	const plan =
		budget &&
		monthlyPlans(budgets.data ?? [], month).find(
			row => ownerKey(row.item) === ownerKey(budget) && sameBudgetPlan(row.item, budget),
		);
	const dismiss = useMutation({
		meta: { ...mutationCacheMeta("budget"), awaitRefetch: true },
		mutationFn: async () => {
			const id = plan!.adjustment?.id;
			const input = budgetDismissal(plan!.item, month, id);
			return id ? monthlyBudgetService.update(id, input) : monthlyBudgetService.create(input);
		},
		onError: error => showToast(error.message, "negative"),
		onSuccess: () =>
			showToast("Restante do mês desconsiderado. Desfaça em Orçamento, Ajustes por mês.", "positive"),
	});
	if (!plan || isReadOnly(plan.item)) return null;
	const included = includedNames(budgets.data ?? [], month, plan.item.id);
	const label = `Desconsiderar o restante de ${budgetLabel(plan.item)}`;
	const props = {
		"aria-label": label,
		disabled: dismiss.isPending,
		size: iconOnly ? ("icon-md" as const) : ("md" as const),
		variant: "outline" as const,
	};
	const content = (
		<>
			<LuCircleOff aria-hidden="true" size={14} />
			{iconOnly ? null : dismiss.isPending ? "Desconsiderando…" : "Desconsiderar"}
		</>
	);
	return included.length ? (
		<ConfirmActionButton
			{...props}
			confirmation={`Desconsidera também: ${included.join(", ")}.`}
			onConfirm={() => dismiss.mutate()}
		>
			{content}
		</ConfirmActionButton>
	) : (
		<Button {...props} onClick={() => dismiss.mutate()} title={iconOnly ? label : undefined}>
			{content}
		</Button>
	);
}
