import { registerAssetDecimals } from "@zaimu/finance/money";
import { HttpException } from "~/shared/errors";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type {
	CryptoAssetReviewProposalReturn,
	ReviewCryptoAssetProposalBody,
} from "../infra/dto/crypto-asset";

export async function listCryptoAssetReviewProposals() {
	return queryRaw<CryptoAssetReviewProposalReturn>(
		`SELECT p."id",p."assetCode",p."authorId",u."name" AS "authorName",p."status",p."reviewerId",p."reason",p."reviewedAt",p."createdAt",
		 a."name",a."decimals",a."baseAssetCode",trim_scale(a."baseAssetUnits")::text AS "baseAssetUnits",a."pegCurrency"
		 FROM "CryptoAssetProposal" p JOIN "Asset" a ON a."code"=p."assetCode" JOIN "user" u ON u."id"=p."authorId"
		 ORDER BY p."createdAt" DESC`,
	);
}

/**
 * Approving publishes the asset to everyone; rejecting keeps it private to its author. Both decisions notify
 * the author and are final.
 */
export async function reviewCryptoAssetProposal(
	reviewerId: string,
	id: string,
	action: ReviewCryptoAssetProposalBody["action"],
	reason?: string,
) {
	const trimmedReason = reason?.trim() || null;
	const result = await withRawTransaction(async () => {
		const [proposal] = await queryRaw<{
			assetCode: string;
			authorId: string;
			status: string;
		}>(`SELECT "assetCode","authorId","status" FROM "CryptoAssetProposal" WHERE "id"=$1 FOR UPDATE`, [
			id,
		]);
		if (!proposal) throw new HttpException("Proposta não encontrada", 404);
		if (proposal.status !== "PENDING") throw new HttpException("Proposta já revisada", 409);
		if (action === "REJECT" && !trimmedReason)
			throw new HttpException("Informe o motivo da rejeição", 400);
		const asset = (
			await queryRaw<{ code: string; decimals: number; status: string }>(
				`SELECT "code","decimals","status" FROM "Asset" WHERE "code"=$1 FOR UPDATE`,
				[proposal.assetCode],
			)
		)[0]!;
		if (asset.status !== "PENDING") throw new HttpException("Criptomoeda já revisada", 409);
		const status = action === "APPROVE" ? "APPROVED" : "REJECTED";
		await executeRaw(
			`UPDATE "Asset" SET "status"=$2::varchar,"userId"=CASE WHEN $2::varchar='APPROVED' THEN NULL ELSE "userId" END,"updatedAt"=NOW() WHERE "code"=$1`,
			[asset.code, action === "APPROVE" ? "APPROVED" : "REJECTED_PRIVATE"],
		);
		await executeRaw(
			`UPDATE "CryptoAssetProposal" SET "status"=$2,"reviewerId"=$3,"reason"=$4,"reviewedAt"=NOW(),"updatedAt"=NOW() WHERE "id"=$1`,
			[id, status, reviewerId, trimmedReason],
		);
		if (proposal.authorId !== reviewerId)
			await executeRaw(
				`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'CRYPTO_ASSET_REVIEW_RESULT',$3)`,
				[
					crypto.randomUUID(),
					proposal.authorId,
					JSON.stringify({
						assetCode: asset.code,
						proposalId: id,
						reason: trimmedReason,
						status,
					}),
				],
			);
		if (action === "APPROVE") await appendGlobalCacheInvalidation(`crypto-asset:${asset.code}`);
		return { assetCode: asset.code, decimals: asset.decimals, id, status };
	});
	if (action === "APPROVE") registerAssetDecimals(result.assetCode, result.decimals);
	return { id: result.id, status: result.status };
}
