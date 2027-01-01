import { useQuery } from "@tanstack/react-query";
import { PreferredMoneyAmount } from "@/components/currency/PreferredMoneyAmount";
import { cardRewardSummary } from "@/components/institution-form/card-rules-summary";
import { Skeleton } from "@/components/ui/Skeleton";
import type { FinancialAccount } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { localAccountCardRules } from "@/lib/institution-card-rules";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";

export function CreditCardAccountSummary({ account }: { account: FinancialAccount }) {
	const identity = useCacheIdentity();
	const cards = useQuery({
		enabled: Boolean(identity),
		queryFn: () => dataService.creditCards.getAll(),
		queryKey: queryKeys.creditCards.list(identity!),
	});
	if (cards.isPending) {
		return (
			<div className="grid gap-4 min-[420px]:grid-cols-2">
				{[1, 2].map(item => (
					<div className="grid gap-2" key={item}>
						<Skeleton className="h-3 w-24" />
						<Skeleton className="h-7 w-32" />
					</div>
				))}
			</div>
		);
	}
	const card = cards.data?.find(item => item.financialAccountId === account.id);
	if (!card) {
		return <p className="text-muted-foreground text-sm">Dados do cartão indisponíveis.</p>;
	}
	const currentBill = Math.max(0, card.currentStatement?.balanceAmount ?? 0);
	const limit = card.limit;
	const rules = localAccountCardRules(account);
	const earnsPoints = rules.cashback?.kind === "POINTS";

	return (
		<div className="grid gap-4 min-[420px]:grid-cols-2">
			<div>
				<p className="text-muted-foreground text-xs">Fatura atual</p>
				<p className="mt-1 text-lg font-bold">
					{
						<PreferredMoneyAmount
							values={[{ amount: currentBill, currency: card.currency ?? "BRL" }]}
						/>
					}
				</p>
			</div>
			<div>
				<p className="text-muted-foreground text-xs">Limite disponível</p>
				<p className="mt-1 text-lg font-bold">
					{
						<PreferredMoneyAmount
							values={[{ amount: limit.availableLimit, currency: card.currency ?? "BRL" }]}
						/>
					}
				</p>
			</div>
			{card.cashbackRate ? (
				<div className="min-[420px]:col-span-2">
					<p className="text-muted-foreground text-xs">{earnsPoints ? "Recompensa" : "Cashback"}</p>
					<p className="mt-1 text-sm font-semibold">
						{earnsPoints
							? cardRewardSummary(rules)
							: `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(card.cashbackRate)}%`}
						{card.cashbackYieldReferenceRate
							? ` · rende ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(card.cashbackYieldReferencePercentage ?? 100)}% de ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(card.cashbackYieldReferenceRate)}% ${card.cashbackYieldPeriod === "YEARLY" ? "ao ano" : "ao mês"}`
							: ""}
					</p>
				</div>
			) : null}
		</div>
	);
}
