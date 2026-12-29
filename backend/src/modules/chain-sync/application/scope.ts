import { resolveTimeZone } from "@zaimu/finance/time-zone";
import { HttpException } from "~/shared/errors";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import type { ChainNetwork } from "../domain/explorer";

export interface AddressScope extends Record<string, unknown> {
	id: string;
	address: string;
	cursor: string | null;
	userId: string;
	accountId: string;
	networkId: string;
	chainId: string | null;
	coingeckoId: string | null;
	timeZone: string;
}
export const chainNetwork = (scope: AddressScope): ChainNetwork => ({
	chainId: scope.chainId,
	coingeckoId: scope.coingeckoId,
	id: scope.networkId,
});

export async function loadAddress(id: string, userId?: string): Promise<AddressScope | null> {
	const [row] = await queryRaw<
		AddressScope & { preferredCountry: string | null; preferredTimeZone: string | null }
	>(
		`SELECT a."id",a."address",a."cursor",f."userId",f."id" AS "accountId",a."networkId",n."chainId",n."coingeckoId",u."preferredCountry",u."preferredTimeZone"
		 FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" JOIN "CryptoNetwork" n ON n."id"=a."networkId" JOIN "user" u ON u."id"=f."userId"
		 WHERE a."id"=$1 AND ($2::text IS NULL OR f."userId"=$2)`,
		[id, userId ?? null],
	);
	return row ? { ...row, timeZone: resolveTimeZone(row.preferredTimeZone, row.preferredCountry) } : null;
}
export async function requireAddress(id: string, userId: string) {
	const scope = await loadAddress(id, userId);
	if (!scope) throw new HttpException("Endereço não encontrado", 404);
	return scope;
}

/** Two addresses of a user may hold both halves of one transfer: their writes never interleave. */
export const lockChainWrites = (userId: string) =>
	executeRaw(`SELECT pg_advisory_xact_lock(hashtextextended('chain-sync:' || $1::text, 0))`, [userId]);
