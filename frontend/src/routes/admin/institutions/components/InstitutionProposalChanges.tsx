import type { InstitutionProposal } from "./InstitutionReviewQueue";
import { InstitutionUpdateDiff } from "./ProposalDiff";

/** What the proposal changes on top of the current version of the institution. */
export function InstitutionProposalChanges({
	current,
	proposal,
}: {
	current?: Record<string, unknown>;
	proposal: Pick<InstitutionProposal, "institutionId" | "kind" | "payload">;
}) {
	return proposal.kind === "INSTITUTION_UPDATE" || proposal.kind === "NEW_INSTITUTION" ? (
		<InstitutionUpdateDiff
			current={current}
			institutionId={proposal.institutionId ?? undefined}
			isNew={proposal.kind === "NEW_INSTITUTION"}
			payload={proposal.payload}
		/>
	) : (
		<dl className="grid min-w-0 gap-2 text-sm">
			{Object.entries(proposal.payload).map(([key, value]) => (
				<div className="min-w-0 break-words" key={key}>
					<dt className="font-medium">{key}</dt>
					<dd>
						Atual:{" "}
						{JSON.stringify(
							Object.entries(current ?? {}).find(
								([field]) => field === (key === "rules" ? "creditCardRules" : key),
							)?.[1],
						) ?? "Sem valor"}{" "}
						- Proposto: {JSON.stringify(value)}
					</dd>
				</div>
			))}
		</dl>
	);
}
