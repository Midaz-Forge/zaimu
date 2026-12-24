import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/Skeleton";
import { getCryptoNetworksReviewProposalsByIdChanges } from "@/lib/api";
import { ProposalComparisonSection } from "../../components";
import { NetworkProposalChanges } from "./NetworkProposalChanges";
import type { AdminNetwork, NetworkProposal } from "./types";

export function NetworkVersionComparison({
	networks,
	proposal,
}: {
	networks: AdminNetwork[] | undefined;
	proposal: NetworkProposal;
}) {
	const changes = useQuery({
		queryFn: () =>
			getCryptoNetworksReviewProposalsByIdChanges({ path: { id: proposal.id } }).then(
				result => result.data,
			),
		queryKey: ["network-review", proposal.id, "changes", proposal.version],
	});
	return (
		<>
			<ProposalComparisonSection title={`Publicado desde a versão ${proposal.baseVersion}`}>
				{changes.isPending ? (
					<Skeleton className="h-16 w-full" />
				) : changes.isError ? (
					<p role="alert">{changes.error.message}</p>
				) : changes.data.length ? (
					changes.data.map(change => (
						<p className="text-sm break-words" key={String(change.after.version)}>
							Versão {String(change.after.version)}:{" "}
							<span className="text-muted-foreground line-through">
								{String(change.before.name)}
							</span>{" "}
							<span className="font-medium">{String(change.after.name)}</span>
						</p>
					))
				) : (
					<p className="text-muted-foreground">
						Sem registro detalhado das mudanças intermediárias.
					</p>
				)}
			</ProposalComparisonSection>
			<ProposalComparisonSection title="Proposta sobre a versão atual">
				<NetworkProposalChanges networks={networks} proposal={proposal} />
			</ProposalComparisonSection>
		</>
	);
}
