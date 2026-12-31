import { useQuery } from "@tanstack/react-query";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { getFinancialAccountsYieldProfileProposalsReview } from "@/lib/api";
import { useAuthStore } from "@/stores";
import { YieldProfileProposalRow } from "./YieldProfileProposalRow";

export type YieldProfileProposal = Awaited<
	ReturnType<typeof getFinancialAccountsYieldProfileProposalsReview>
>["data"][number];

export function YieldProfileProposalReview() {
	const userId = useAuthStore(state => state.user?.id);
	const query = useQuery({
		queryFn: () => getFinancialAccountsYieldProfileProposalsReview({}).then(result => result.data),
		queryKey: ["admin-yield-profile-proposals", userId],
	});
	const total = query.data?.length ?? 0;
	return (
		<CollapsibleListingSection
			description="Perfis de conta sugeridos pelos usuários; nada muda no catálogo até a aprovação."
			summary={
				query.isPending
					? "Carregando quantidade..."
					: query.isError
						? "Quantidade indisponível"
						: `${total} ${total === 1 ? "sugestão pendente" : "sugestões pendentes"}`
			}
			title="Sugestões de perfis de conta"
		>
			{query.isPending ? (
				<div className="space-y-3">
					<Skeleton className="h-28 w-full rounded-xl" />
					<Skeleton className="h-28 w-full rounded-xl" />
				</div>
			) : query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : total ? (
				query.data.map(proposal => <YieldProfileProposalRow key={proposal.id} proposal={proposal} />)
			) : (
				<p className="text-muted-foreground text-sm">Nenhuma sugestão pendente.</p>
			)}
		</CollapsibleListingSection>
	);
}
