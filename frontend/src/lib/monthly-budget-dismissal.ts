import { isForeign } from "@/components/sharing";
import type { MonthlyBudget, MonthlyBudgetInput } from "./monthly-budget-service";

/** The single-month record that dismisses what is left of a plan. */
export function budgetDismissal(
	plan: MonthlyBudget,
	month: string,
	adjustmentId?: string,
): MonthlyBudgetInput {
	return {
		amount: 0,
		currency: plan.currency,
		endMonth: month,
		matchTitle: plan.matchTitle,
		name: plan.name,
		parentBudgetId: plan.parentBudgetId ?? null,
		source: plan.source,
		startMonth: month,
		storeName: plan.storeName,
		tag: plan.tag,
		// Only creation takes an owner: the dismissal of a shared plan belongs to whoever owns it.
		...(!adjustmentId && isForeign(plan) ? { ownerId: plan.ownerId } : {}),
	};
}
