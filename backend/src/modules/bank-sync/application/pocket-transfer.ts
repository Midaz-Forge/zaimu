import { resolveImportFiatCode } from "~/modules/accounts/application/account-assets";
import { queryRaw } from "~/shared/infra/sql";
import type { NormalizedRecord } from "../domain/normalize";
import { parsePocketTransfer, pocketKey } from "../domain/pocket-transfer";
import type { Binding } from "./candidates";

export interface PocketTransfer {
	originFinancialAccountId: string;
	destinationFinancialAccountId: string;
}

/**
 * The transfer a "Dinheiro reservado/retirado X" bank record stands for: between the bound account and the user's own
 * savings account named X (the pocket, which the provider does not expose). Several accounts with that name resolve
 * to the one of the same institution as the bound account; still ambiguous or currency-incompatible means no suggestion.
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
	const key = pocketKey(parsed.pocket);
	const accounts = await queryRaw<{ id: string; institutionId: string | null; name: string | null }>(
		`SELECT "id", "institutionId", "name" FROM "FinancialAccount" WHERE "userId"=$1 AND "type"='SAVINGS' AND "name" IS NOT NULL AND "id"<>$2`,
		[userId, binding.financialAccountId],
	);
	let matches = accounts.filter(account => account.name && pocketKey(account.name) === key);
	if (matches.length > 1) {
		const [bound] = await queryRaw<{ institutionId: string | null }>(
			`SELECT "institutionId" FROM "FinancialAccount" WHERE "id"=$1`,
			[binding.financialAccountId],
		);
		matches = matches.filter(
			account => bound?.institutionId && account.institutionId === bound.institutionId,
		);
	}
	if (matches.length !== 1) return null;
	const pocketId = matches[0]!.id;
	// An account that cannot hold the bank's currency cannot receive its transfer either.
	const [boundCurrency, pocketCurrency] = await Promise.all([
		resolveImportFiatCode(binding.financialAccountId, remote.currency, userId).catch(() => null),
		resolveImportFiatCode(pocketId, remote.currency, userId).catch(() => null),
	]);
	if (!boundCurrency || boundCurrency !== pocketCurrency) return null;
	return parsed.direction === "RESERVE"
		? { destinationFinancialAccountId: pocketId, originFinancialAccountId: binding.financialAccountId }
		: { destinationFinancialAccountId: binding.financialAccountId, originFinancialAccountId: pocketId };
}
