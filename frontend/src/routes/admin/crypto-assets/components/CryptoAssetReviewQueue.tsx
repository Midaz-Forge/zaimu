import { useQuery } from "@tanstack/react-query";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { getCryptoAssetsReviewProposals } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import { CryptoAssetProposalRow } from "./CryptoAssetProposalRow";

export function CryptoAssetReviewQueue() {
	const userId = useAuthStore(state => state.user?.id);
	const query = useQuery({
		queryFn: () => getCryptoAssetsReviewProposals({}).then(result => result.data),
		queryKey: ["crypto-assets-review", userId],
	});
	// Approved suggestions are already published in the catalog above.
	const proposals = query.data?.filter(item => item.status !== "APPROVED");
	const total = proposals?.length ?? 0;
	const pending = proposals?.filter(item => item.status === "PENDING").length ?? 0;
	return (
		<CollapsibleListingSection
			description="Sugestões de novas criptomoedas enviadas pelos usuários; nada fica público até a aprovação."
			summary={
				query.isPending
					? "Carregando quantidade..."
					: query.isError
						? "Quantidade indisponível"
						: `${total} ${total === 1 ? "sugestão" : "sugestões"} - ${pending} ${pending === 1 ? "pendente" : "pendentes"}`
			}
			title="Revisão de criptomoedas"
		>
			{query.isPending ? (
				<div className="space-y-3">
					<Skeleton className="h-28 w-full rounded-xl" />
					<Skeleton className="h-28 w-full rounded-xl" />
				</div>
			) : query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : proposals?.length ? (
				proposals.map(proposal => <CryptoAssetProposalRow key={proposal.id} proposal={proposal} />)
			) : (
				<p className="text-muted-foreground text-sm">Nenhuma sugestão registrada.</p>
			)}
		</CollapsibleListingSection>
	);
}
