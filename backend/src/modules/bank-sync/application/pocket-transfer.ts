import { resolveImportFiatCode } from "~/modules/accounts/application/account-assets";
import { saveAccountHoldings } from "~/modules/accounts/application/account-holdings";
import { queryRaw } from "~/shared/infra/sql";
import type { NormalizedRecord } from "../domain/normalize";
import { parsePocketTransfer, pocketKey } from "../domain/pocket-transfer";
import type { Binding } from "./candidates";

export interface PocketTransfer {
	originFinancialAccountId: string;
	destinationFinancialAccountId: string;
}

interface BoundAccount extends Record<string, unknown> {
	countryCode: string | null;
	institutionAlias: string | null;
	institutionId: string | null;
	offered: string[] | null;
	yieldCurrency: string | null;
}

/**
 * The transfer a "Dinheiro reservado/retirado X" bank record stands for: between the bound account and the user's own
 * savings account named X at the same institution (the pocket, which the provider does not expose). When the user has
 * none yet it is created, copying institution, alias and country from the bound account, as long as the institution
 * offers savings accounts. Several homonyms or a currency the accounts cannot hold mean no suggestion.
 */
export async function findPocketTransfer(
	userId: string,
	binding: Pick<Binding, "creditCardId" | "financialAccountId">,
	remote: Pick<NormalizedRecord, "amount" | "currency" | "description" | "operation">,
): Promise<PocketTransfer | null> {
	if (binding.creditCardId || !binding.financialAccountId || remote.operation !== "TRANSACTION")
		return null;
	const parsed = parsePocketTransfer(remote.description, remote.amount);
	if (!parsed) return null;
	const [bound] = await queryRaw<BoundAccount>(
		`SELECT a."countryCode", a."institutionAlias", a."institutionId", a."yieldCurrency", i."accountTypes"::text[] AS "offered"
		 FROM "FinancialAccount" a LEFT JOIN "FinancialInstitution" i ON i."id"=a."institutionId" WHERE a."id"=$1 AND a."userId"=$2`,
		[binding.financialAccountId, userId],
	);
	if (!bound) return null;
	const key = pocketKey(parsed.pocket);
	const named = (
		await queryRaw<{ id: string; name: string | null }>(
			`SELECT "id", "name" FROM "FinancialAccount" WHERE "userId"=$1 AND "type"='SAVINGS' AND "name" IS NOT NULL AND "id"<>$2 AND "institutionId" IS NOT DISTINCT FROM $3`,
			[userId, binding.financialAccountId, bound.institutionId],
		)
	).filter(account => account.name && pocketKey(account.name) === key);
	if (named.length > 1) return null;
	let pocketId = named[0]?.id;
	if (!pocketId) {
		if (bound.offered?.length && !bound.offered.includes("SAVINGS")) return null;
		const boundCurrency = await resolveImportFiatCode(
			binding.financialAccountId,
			remote.currency,
			userId,
		).catch(() => null);
		if (!boundCurrency || boundCurrency !== remote.currency) return null;
		pocketId = crypto.randomUUID();
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type","institutionId","institutionAlias","countryCode","yieldCurrency") VALUES ($1,$2,$3,'SAVINGS',$4,$5,$6,$7)`,
			[
				pocketId,
				userId,
				parsed.pocket,
				bound.institutionId,
				bound.institutionAlias,
				bound.countryCode,
				bound.yieldCurrency,
			],
		);
		await saveAccountHoldings(pocketId, [{ assetCode: boundCurrency, balance: "0" }]);
	} else {
		// An account that cannot hold the bank's currency cannot receive its transfer either.
		const [boundCurrency, pocketCurrency] = await Promise.all([
			resolveImportFiatCode(binding.financialAccountId, remote.currency, userId).catch(() => null),
			resolveImportFiatCode(pocketId, remote.currency, userId).catch(() => null),
		]);
		if (!boundCurrency || boundCurrency !== pocketCurrency) return null;
	}
	return parsed.direction === "RESERVE"
		? { destinationFinancialAccountId: pocketId, originFinancialAccountId: binding.financialAccountId }
		: { destinationFinancialAccountId: binding.financialAccountId, originFinancialAccountId: pocketId };
}
