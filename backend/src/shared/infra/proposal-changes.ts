import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

const sources = {
	institution: {
		audit: "InstitutionReviewAudit",
		entity: "institutionId",
		proposal: "FinancialInstitutionProposal",
	},
	network: { audit: "CryptoNetworkReviewAudit", entity: "networkId", proposal: "CryptoNetworkProposal" },
} as const;

/** Reviews published after the proposal's base version, oldest first, taken from the review audit. */
export async function listProposalChanges(kind: keyof typeof sources, proposalId: string) {
	const { audit, entity, proposal } = sources[kind];
	const [target] = await queryRaw<{ baseVersion: number | null; entityId: string | null }>(
		`SELECT "baseVersion","${entity}" AS "entityId" FROM "${proposal}" WHERE "id"=$1`,
		[proposalId],
	);
	if (!target) throw new HttpException("Proposta não encontrada", 404);
	if (target.baseVersion === null || !target.entityId) return [];
	return queryRaw<{
		after: Record<string, unknown>;
		before: Record<string, unknown>;
		kind: string;
		proposal: Record<string, unknown>;
		reviewedAt: Date;
	}>(
		`SELECT a."payload"->'before' AS "before",a."payload"->'after' AS "after",a."payload"->'proposal' AS "proposal",p."kind",a."createdAt" AS "reviewedAt" FROM "${audit}" a JOIN "${proposal}" p ON p."id"=a."proposalId" WHERE p."${entity}"=$1 AND a."payload"->'after'->>'id'=$1 AND (a."payload"->'after'->>'version')::int>(a."payload"->'before'->>'version')::int AND (a."payload"->'after'->>'version')::int>$2 ORDER BY a."createdAt",a."id"`,
		[target.entityId, target.baseVersion],
	);
}
