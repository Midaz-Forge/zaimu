import { useQuery } from "@tanstack/react-query";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { getStoresReviewProposals } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import { StoreProposalRow } from "./StoreProposalRow";

export function StoreReviewQueue() {
	const userId = useAuthStore(state => state.user?.id);
	const query = useQuery({
		queryFn: () => getStoresReviewProposals({}).then(result => result.data),
		queryKey: ["store-review", userId],
	});
	const total = query.data?.length ?? 0;
	return (
		<CollapsibleListingSection
			description="Nomes, junções, tags e padrões de descrição sugeridos pelos usuários."
			summary={
				query.isPending
					? "Carregando quantidade..."
					: query.isError
						? "Quantidade indisponível"
						: `${total} ${total === 1 ? "sugestão pendente" : "sugestões pendentes"}`
			}
			title="Sugestões"
		>
			{query.isPending ? (
				<Skeleton className="h-40 w-full rounded-xl" />
			) : query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : total ? (
				query.data.map(proposal => <StoreProposalRow key={proposal.id} proposal={proposal} />)
			) : (
				<p className="text-muted-foreground text-sm">Nenhuma sugestão pendente.</p>
			)}
		</CollapsibleListingSection>
	);
}
