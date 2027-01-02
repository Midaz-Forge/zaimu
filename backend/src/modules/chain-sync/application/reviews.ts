import { ensureAccountAssetCatalog } from "~/modules/accounts/application/account-assets";
import { affectedUsers, SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import { createCryptoAssetSuggestion } from "~/modules/crypto-assets/application/crypto-assets";
import { assertVisibleAsset } from "~/modules/crypto-assets/application/visibility";
import type { CreateCryptoAssetBody } from "~/modules/crypto-assets/infra/dto/crypto-asset";
import { visibleNetwork } from "~/modules/networks/application/visible-network";
import { HttpException } from "~/shared/errors";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import { NATIVE_CONTRACT } from "../domain/records";
import { ledgerScope, type MovementRecord, postMovement } from "./ledger";
import { loadAddress, lockChainWrites } from "./scope";
import { nativeAssetOf } from "./token-identity";

export async function listReviews(userId: string) {
	const [tokens, duplicates] = await Promise.all([
		queryRaw<{
			contract: string | null;
			count: number;
			financialAccountIds: string[];
			ignored: boolean;
			lastAt: Date;
			name: string;
			networkId: string;
			symbol: string;
			decimals: number | null;
		}>(
			`SELECT a."networkId",r."contract",max(r."symbol") AS "symbol",max(r."tokenName") AS "name",count(*)::integer AS "count",max(r."occurredAt") AS "lastAt",max(r."decimals")::integer AS "decimals",
			 bool_and(r."state"='IGNORED') AS "ignored",array_agg(DISTINCT a."financialAccountId") AS "financialAccountIds"
			 FROM "ChainSyncRecord" r JOIN "CryptoAccountAddress" a ON a."id"=r."addressId" JOIN "FinancialAccount" f ON f."id"=a."financialAccountId"
			 WHERE f."userId"=$1 AND ((r."state"='REVIEW' AND r."reason"='UNKNOWN_TOKEN') OR (r."state"='IGNORED' AND r."reason"='TOKEN'))
			 GROUP BY a."networkId",r."contract" ORDER BY "lastAt" DESC,a."networkId",r."contract"`,
			[userId],
		),
		queryRaw<{
			amount: string;
			assetCode: string;
			direction: "IN" | "OUT";
			entryAmount: string;
			entryDate: string;
			entryDescription: string | null;
			financialAccountId: string;
			hash: string;
			id: string;
			networkId: string;
			occurredAt: Date;
		}>(
			`SELECT r."id",r."hash",r."direction",r."assetCode",r."amount"::text AS "amount",r."occurredAt",a."financialAccountId",a."networkId",
			 (CASE WHEN r."direction"='IN' THEN COALESCE(t."destinationAmount",t."amount") ELSE t."amount" END)::text AS "entryAmount",t."date"::text AS "entryDate",t."description" AS "entryDescription"
			 FROM "ChainSyncRecord" r JOIN "CryptoAccountAddress" a ON a."id"=r."addressId" JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" JOIN "Transaction" t ON t."id"=r."transactionId"
			 WHERE f."userId"=$1 AND r."state"='REVIEW' AND r."reason"='POSSIBLE_DUPLICATE' ORDER BY r."occurredAt" DESC,r."id"`,
			[userId],
		),
	]);
	return {
		duplicates: duplicates.map(row => ({ ...row, occurredAt: row.occurredAt.toISOString() })),
		tokens: tokens.map(row => ({ ...row, lastAt: row.lastAt.toISOString() })),
	};
}

interface PendingRecord
	extends Omit<MovementRecord, "assetCode" | "internal" | "trade">, Record<string, unknown> {
	addressId: string;
	assetCode: string | null;
	siblings: number;
	opposite: number;
}
const pendingColumns = `r."id",r."addressId",r."hash",r."direction",r."assetCode",r."amount"::text AS "amount",r."fee"::text AS "fee",r."counterparty",r."occurredAt",
 (SELECT count(*)::integer FROM "ChainSyncRecord" s WHERE s."addressId"=r."addressId" AND s."hash"=r."hash" AND s."id"<>r."id" AND s."identity" NOT LIKE '%|FEE') AS "siblings",
 (SELECT count(*)::integer FROM "ChainSyncRecord" s WHERE s."addressId"=r."addressId" AND s."hash"=r."hash" AND s."direction"<>r."direction" AND s."identity" NOT LIKE '%|FEE') AS "opposite"`;

async function post(userId: string, record: PendingRecord, assetCode: string, force: boolean) {
	const address = await loadAddress(record.addressId, userId);
	if (!address) throw new HttpException("Endereço não encontrado", 404);
	await postMovement(
		ledgerScope(address, await nativeAssetOf(userId, address.networkId)),
		{ ...record, assetCode, internal: false, trade: record.siblings === 1 && record.opposite === 1 },
		force,
	);
}
const write = async (userId: string, operation: () => Promise<void>) => {
	await withWorkerCacheWrite(await affectedUsers(userId), SYNC_NAMESPACES, async () => {
		await lockChainWrites(userId);
		await operation();
	});
	return { success: true };
};

/** Says what a contract is (or that it is to be ignored) and settles every movement waiting for that answer. */
export async function decideToken(
	userId: string,
	input: {
		networkId: string;
		contract: string | null;
		assetCode?: string | null;
		newAsset?: CreateCryptoAssetBody;
	},
) {
	if (input.assetCode && input.newAsset)
		throw new HttpException("Escolha um ativo existente ou crie um novo, não ambos", 400);
	await visibleNetwork(userId, input.networkId);
	return write(userId, async () => {
		const assetCode = input.newAsset
			? (await createCryptoAssetSuggestion(userId, input.newAsset)).code
			: (input.assetCode?.toUpperCase() ?? null);
		if (assetCode) {
			await ensureAccountAssetCatalog(assetCode);
			const asset = await assertVisibleAsset(assetCode, userId, "Selecione um ativo cripto");
			if (asset.kind !== "CRYPTO") throw new HttpException("Selecione um ativo cripto", 400);
		}
		await executeRaw(
			`INSERT INTO "CryptoTokenDecision" ("userId","networkId","contract","assetCode") VALUES ($1,$2,$3,$4) ON CONFLICT ("userId","networkId","contract") DO UPDATE SET "assetCode"=EXCLUDED."assetCode"`,
			[userId, input.networkId, input.contract ?? NATIVE_CONTRACT, assetCode],
		);
		const pending = `FROM "CryptoAccountAddress" a, "FinancialAccount" f WHERE a."id"=r."addressId" AND f."id"=a."financialAccountId" AND f."userId"=$1 AND a."networkId"=$2 AND r."contract" IS NOT DISTINCT FROM $3::text
		 AND ((r."state"='REVIEW' AND r."reason"='UNKNOWN_TOKEN') OR (r."state"='IGNORED' AND r."reason"='TOKEN'))`;
		if (!assetCode) {
			await executeRaw(
				`UPDATE "ChainSyncRecord" r SET "state"='IGNORED',"reason"='TOKEN',"updatedAt"=now() ${pending}`,
				[userId, input.networkId, input.contract],
			);
			return;
		}
		const records = await queryRaw<PendingRecord>(
			`UPDATE "ChainSyncRecord" r SET "assetCode"=$4,"updatedAt"=now() ${pending} RETURNING ${pendingColumns}`,
			[userId, input.networkId, input.contract, assetCode],
		);
		// A token the sync saw on the network is accepted there: the admin list only has to allow it.
		if (records.length)
			await executeRaw(
				`UPDATE "CryptoNetwork" SET "allowedAssetCodes"=ARRAY(SELECT DISTINCT code FROM unnest(array_append("allowedAssetCodes",$2)) code ORDER BY code),"version"="version"+1,"updatedAt"=now()
				 WHERE "id"=$1 AND cardinality("allowedAssetCodes")>0 AND NOT ($2::text=ANY("allowedAssetCodes"::text[]))`,
				[input.networkId, assetCode],
			);
		records.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
		for (const record of records) await post(userId, record, assetCode, false);
	});
}

/** LINK keeps the user's entry as this movement; POST records the movement apart from it. */
export const resolveDuplicate = (userId: string, id: string, action: "LINK" | "POST") =>
	write(userId, async () => {
		const [record] = await queryRaw<PendingRecord>(
			`SELECT ${pendingColumns} FROM "ChainSyncRecord" r JOIN "CryptoAccountAddress" a ON a."id"=r."addressId" JOIN "FinancialAccount" f ON f."id"=a."financialAccountId"
			 WHERE r."id"=$1 AND f."userId"=$2 AND r."state"='REVIEW' AND r."reason"='POSSIBLE_DUPLICATE' FOR UPDATE OF r`,
			[id, userId],
		);
		if (!record?.assetCode) throw new HttpException("Movimentação não encontrada", 404);
		if (action === "LINK")
			await executeRaw(
				`UPDATE "ChainSyncRecord" SET "state"='LINKED',"reason"=NULL,"updatedAt"=now() WHERE "id"=$1`,
				[id],
			);
		else await post(userId, record, record.assetCode, true);
	});
