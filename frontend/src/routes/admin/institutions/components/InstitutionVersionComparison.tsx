import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/Skeleton";
import { getFinancialInstitutionsReviewProposalsByIdChanges } from "@/lib/api";
import { ProposalComparisonSection } from "../../components";
import { InstitutionProposalChanges } from "./InstitutionProposalChanges";
import type { InstitutionProposal } from "./InstitutionReviewQueue";
import { InstitutionUpdateDiff } from "./ProposalDiff";

const SECTIONS = ["policies", "profiles", "removedPolicies"];

/** Fields a published review changed, plus the profile and policy sections it carried. */
function publishedPayload({
	after,
	before,
	proposal,
}: Record<"after" | "before" | "proposal", Record<string, unknown>>) {
	return Object.fromEntries([
		...Object.entries(after).filter(
			([key, value]) => JSON.stringify(before[key]) !== JSON.stringify(value),
		),
		...Object.entries(proposal).filter(([key]) => SECTIONS.includes(key)),
	]);
}

export function InstitutionVersionComparison({
	current,
	proposal,
}: {
	current?: Record<string, unknown>;
	proposal: InstitutionProposal;
}) {
	const changes = useQuery({
		queryFn: () =>
			getFinancialInstitutionsReviewProposalsByIdChanges({ path: { id: proposal.id } }).then(
				result => result.data,
			),
		queryKey: ["institution-review", proposal.id, "changes", proposal.version],
	});
	return (
		<>
			<ProposalComparisonSection title={`Publicado desde a versão ${proposal.baseVersion}`}>
				{changes.isPending ? (
					<Skeleton className="h-28 w-full" />
				) : changes.isError ? (
					<p role="alert">{changes.error.message}</p>
				) : changes.data.length ? (
					changes.data.map(change =>
						change.kind === "INSTITUTION_UPDATE" || change.kind === "NEW_INSTITUTION" ? (
							<InstitutionUpdateDiff
								current={change.before}
								institutionId={proposal.institutionId ?? undefined}
								key={String(change.after.version)}
								payload={publishedPayload(change)}
							/>
						) : (
							<InstitutionProposalChanges
								current={change.before}
								key={String(change.after.version)}
								proposal={{
									institutionId: proposal.institutionId,
									kind: change.kind,
									payload: change.proposal,
								}}
							/>
						),
					)
				) : (
					<p className="text-muted-foreground">
						Sem registro detalhado das mudanças intermediárias.
					</p>
				)}
			</ProposalComparisonSection>
			<ProposalComparisonSection title="Proposta sobre a versão atual">
				<InstitutionProposalChanges current={current} proposal={proposal} />
			</ProposalComparisonSection>
		</>
	);
}
