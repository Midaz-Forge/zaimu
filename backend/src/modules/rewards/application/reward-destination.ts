import type { CashbackDestinationType } from "@zaimu/finance/cashback-rules";
import { isCryptoAsset } from "@zaimu/finance/money";
import {
	ensureAccountAssetCatalog,
	resolveAccountAsset,
} from "~/modules/accounts/application/account-assets";
import { assertVisibleAsset } from "~/modules/crypto-assets/application/visibility";
import { visibleNetwork } from "~/modules/networks/application/visible-network";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { HttpException } from "~/shared/errors";
import type { RawQuery } from "./cashback-types";

export interface RewardDestination {
	accountId: string;
	assetCode: string;
	networkId: string | null;
}

/** Money the user's account already holds; the payment's currency only when it holds that too or there is no account. */
async function destinationCurrency(
	query: RawQuery,
	input: { institutionId: string; purchaseCurrency: string; type: CashbackDestinationType; userId: string },
	restrictedStoreId: string | null,
) {
	const [held] = await query<{ assetCode: string }>(
		`SELECT f."assetCode" FROM "FinancialAccount" a JOIN "FinancialAccountAsset" f ON f."financialAccountId"=a."id"
		 JOIN "Asset" asset ON asset."code"=f."assetCode" AND asset."kind"='FIAT'
		 LEFT JOIN "RewardsAccount" r ON r."financialAccountId"=a."id"
		 WHERE a."userId"=$1 AND a."institutionId"=$2 AND a."type"=$3::"FinancialAccountType"
		 AND ($3<>'REWARDS' OR (r."kind"='CASHBACK' AND r."assetCode"=f."assetCode"))
		 AND a."restrictedStoreId" IS NOT DISTINCT FROM $4::varchar
		 ORDER BY f."assetCode"=$5 DESC,a."createdAt",a."id",f."assetCode"=a."yieldCurrency" DESC NULLS LAST,f."assetCode" LIMIT 1`,
		[input.userId, input.institutionId, input.type, restrictedStoreId, input.purchaseCurrency],
	);
	return held?.assetCode ?? input.purchaseCurrency;
}

/** Account of the institution that receives a rule's cashback: the user's own when there is one, else a new nameless one. */
export async function ruleDestination(
	query: RawQuery,
	input: {
		/** Null follows the currency of the account that receives it. */
		assetCode: string | null;
		institutionId: string;
		networkId: string | null;
		purchaseCurrency: string;
		restrictedStore?: string | null;
		type: CashbackDestinationType;
		userId: string;
	},
): Promise<RewardDestination> {
	const { institutionId, networkId, type, userId } = input;
	if (type === "CRYPTO") {
		if (!networkId) throw new HttpException("Selecione a rede do ativo", 400);
		await visibleNetwork(userId, networkId);
	}
	let restrictedStoreId: string | null = null;
	if (input.restrictedStore?.trim()) {
		const { normalizedName } = normalizeStoreName(input.restrictedStore);
		const [store] = await query<{ id: string }>(
			`SELECT COALESCE("mergedIntoId","id") AS "id" FROM "Store" WHERE "normalizedName"=$1`,
			[normalizedName],
		);
		if (!store) throw new HttpException("Loja da restrição do cashback não encontrada", 400);
		restrictedStoreId = store.id;
	}
	const assetCode = input.assetCode ?? (await destinationCurrency(query, input, restrictedStoreId));
	await ensureAccountAssetCatalog(assetCode);
	if (isCryptoAsset(assetCode)) await assertVisibleAsset(assetCode, userId);
	await query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
		`cashback-destination:${userId}:${institutionId}:${type}:${assetCode}:${restrictedStoreId ?? ""}`,
	]);
	const [existing] = await query<{ id: string }>(
		`SELECT a."id" FROM "FinancialAccount" a LEFT JOIN "RewardsAccount" r ON r."financialAccountId"=a."id"
		 WHERE a."userId"=$1 AND a."institutionId"=$2 AND a."type"=$3::"FinancialAccountType"
		 AND ($3<>'REWARDS' OR (r."kind"='CASHBACK' AND r."assetCode"=$4))
		 AND a."restrictedStoreId" IS NOT DISTINCT FROM $6::varchar
		 ORDER BY EXISTS(SELECT 1 FROM "CryptoAccountHolding" c WHERE c."financialAccountId"=a."id" AND c."assetCode"=$4 AND c."networkId"=$5) DESC,
		 EXISTS(SELECT 1 FROM "FinancialAccountAsset" f WHERE f."financialAccountId"=a."id" AND f."assetCode"=$4) DESC,
		 a."createdAt",a."id" LIMIT 1`,
		[userId, institutionId, type, assetCode, networkId, restrictedStoreId],
	);
	const accountId = existing?.id ?? crypto.randomUUID();
	if (!existing) {
		await query(
			`INSERT INTO "FinancialAccount" ("id","userId","institutionId","name","type","yieldCurrency","restrictedStoreId","updatedAt") VALUES ($1,$2,$3,NULL,$4::"FinancialAccountType",$5,$6,NOW())`,
			[
				accountId,
				userId,
				institutionId,
				type,
				isCryptoAsset(assetCode) ? null : assetCode,
				restrictedStoreId,
			],
		);
	}
	if (type === "CRYPTO")
		await query(
			`INSERT INTO "CryptoAccountHolding" ("financialAccountId","assetCode","networkId") VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
			[accountId, assetCode, networkId],
		);
	else
		await query(
			`INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ($1,$2,0) ON CONFLICT DO NOTHING`,
			[accountId, assetCode],
		);
	if (!existing && type === "REWARDS")
		await query(
			`INSERT INTO "RewardsAccount" ("id","financialAccountId","kind","initialBalance","conversionCurrency","assetCode","updatedAt") VALUES ($1,$2,'CASHBACK',0,$3,$4,NOW())`,
			[crypto.randomUUID(), accountId, input.purchaseCurrency, assetCode],
		);
	return { accountId, assetCode, networkId: type === "CRYPTO" ? networkId : null };
}

/** Account the user picked for a program's cashback. Cashback is always money: points accounts do not take it. */
export async function chosenDestination(
	query: RawQuery,
	userId: string,
	input: { accountId: string; assetCode?: string | null; networkId?: string | null },
): Promise<RewardDestination> {
	const [account] = await query<{ kind: string | null; type: string }>(
		`SELECT a."type"::text AS "type",r."kind"::text AS "kind" FROM "FinancialAccount" a LEFT JOIN "RewardsAccount" r ON r."financialAccountId"=a."id" WHERE a."id"=$1 AND a."userId"=$2`,
		[input.accountId, userId],
	);
	if (!account) throw new HttpException("Conta de destino do cashback não encontrada", 404);
	if (
		!["CASH", "CHECKING", "CRYPTO", "REWARDS", "SAVINGS"].includes(account.type) ||
		account.kind === "POINTS"
	)
		throw new HttpException("Esta conta não pode receber cashback", 400);
	const holding = await resolveAccountAsset(input.accountId, input.assetCode, {
		create: true,
		userId,
		...(input.networkId !== undefined && { networkId: input.networkId }),
	});
	return { accountId: input.accountId, assetCode: holding.assetCode, networkId: holding.networkId };
}
