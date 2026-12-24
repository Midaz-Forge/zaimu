import type { AdminNetwork, NetworkProposal } from "./types";

/** What the proposal changes on top of the current version of the network. */
export function NetworkProposalChanges({
	networks,
	proposal,
}: {
	networks: AdminNetwork[] | undefined;
	proposal: NetworkProposal;
}) {
	if (proposal.kind === "MERGE")
		return (
			<p className="text-sm break-words">
				Mesclar {proposal.name ?? "rede"} em{" "}
				{networks?.find(item => item.id === proposal.payload.targetId)?.name ??
					proposal.payload.targetId}
			</p>
		);
	if (proposal.kind !== "UPDATE" || !proposal.name || !proposal.payload.name) return null;
	return (
		<p className="text-sm break-words">
			Atual: {proposal.name} - Proposto: {proposal.payload.name}
		</p>
	);
}
