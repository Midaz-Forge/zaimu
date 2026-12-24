import { useMutation, useQuery } from "@tanstack/react-query";
import { sameBudgetPlan } from "@zaimu/finance/monthly-budget";
import { LuCircleOff } from "react-icons/lu";
import { isReadOnly } from "@/components/sharing";
import { ownerKey } from "@/components/sharing/ownership";
import { Button } from "@/components/ui/Button";
import { budgetDismissal } from "@/lib/monthly-budget-dismissal";
import { monthlyBudgetService } from "@/lib/monthly-budget-service";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { monthlyPlans } from "@/routes/budget/components/budget-plan";
import { showToast } from "@/stores";

/** Stops expecting the rest of a budget in the month of its projected reserve. */
export function ShortfallDismissButton({ budgetId, month }: { budgetId: string; month: string }) {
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
	return (
		<Button disabled={dismiss.isPending} onClick={() => dismiss.mutate()} size="md" variant="outline">
			<LuCircleOff aria-hidden="true" size={14} />
			{dismiss.isPending ? "Desconsiderando…" : "Desconsiderar"}
		</Button>
	);
}
