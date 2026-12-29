import { visibleNetwork } from "~/modules/networks/application/visible-network";
import { createEventEnvelope } from "~/shared/application/events";
import { HttpException } from "~/shared/errors";
import { PostgresOutbox } from "~/shared/infra/outbox";
import { executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { normalizeChainAddress } from "../domain/address";
import { findExplorer } from "../infra/explorers";
import { lockChainWrites, requireAddress } from "./scope";

const maxAddresses = 100;

const enqueue = (id: string, userId: string) =>
	new PostgresOutbox().append(
		createEventEnvelope({
			aggregateId: id,
			aggregateType: "chainSync",
			correlationId: crypto.randomUUID(),
			eventType: "command.chain-sync",
			payload: { addressId: id },
			userIds: [userId],
		}),
	);

/** A lost delivery is picked up again once this lease ends. */
const queuedLease = "now()+interval '10 minutes'";

export async function addAddresses(
	userId: string,
	input: { financialAccountId: string; networkIds: string[]; address: string },
) {
	const networkIds = [...new Set(input.networkIds)];
	const networks = await Promise.all(networkIds.map(id => visibleNetwork(userId, id)));
	const identities = await queryRaw<{
		chainId: string | null;
		coingeckoId: string | null;
		id: string;
	}>(`SELECT "id","chainId","coingeckoId" FROM "CryptoNetwork" WHERE "id"=ANY($1::text[])`, [networkIds]);
	const nameOf = new Map(networks.map(network => [network.id, network.name]));
	const planned = identities.map(network => {
		const address = normalizeChainAddress(network, input.address);
		if (!address)
			throw new HttpException(`Endereço inválido para a rede ${nameOf.get(network.id) ?? ""}`, 400);
		return { address, networkId: network.id };
	});
	return withRawTransaction(async () => {
		await lockChainWrites(userId);
		const [account] = await queryRaw<{ type: string }>(
			`SELECT "type"::text AS "type" FROM "FinancialAccount" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE`,
			[input.financialAccountId, userId],
		);
		if (!account) throw new HttpException("Conta não encontrada", 404);
		if (account.type !== "CRYPTO")
			throw new HttpException("Somente contas cripto possuem endereços", 400);
		const [total] = await queryRaw<{ count: number }>(
			`SELECT count(*)::integer AS "count" FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" WHERE f."userId"=$1`,
			[userId],
		);
		if (total!.count + planned.length > maxAddresses)
			throw new HttpException(`Limite de ${maxAddresses} endereços atingido`, 409);
		for (const { address, networkId } of planned) {
			// The same address in two accounts would count its balance twice.
			const [taken] = await queryRaw<{ name: string | null }>(
				`SELECT f."name" FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" WHERE f."userId"=$1 AND a."networkId"=$2 AND a."address"=$3`,
				[userId, networkId, address],
			);
			if (taken)
				throw new HttpException(
					`Este endereço já está vinculado na rede ${nameOf.get(networkId) ?? ""}`,
					409,
				);
			const id = crypto.randomUUID();
			await executeRaw(
				`INSERT INTO "CryptoAccountAddress" ("id","financialAccountId","networkId","address","status","lockedUntil") VALUES ($1,$2,$3,$4,'QUEUED',${queuedLease})`,
				[id, input.financialAccountId, networkId, address],
			);
			await enqueue(id, userId);
		}
		return { success: true };
	});
}

/** The entries it recorded stay: they are the account's history. Linking it again reconciles with them. */
export async function removeAddress(userId: string, id: string) {
	await withRawTransaction(async () => {
		await lockChainWrites(userId);
		const scope = await requireAddress(id, userId);
		await executeRaw(`DELETE FROM "CryptoAccountAddress" WHERE "id"=$1`, [scope.id]);
	});
	return { success: true };
}

/** Queues the user's idle addresses, at most once a minute each. */
export async function requestSync(userId: string, financialAccountId?: string) {
	return withRawTransaction(async () => {
		const rows = await queryRaw<{ id: string }>(
			`UPDATE "CryptoAccountAddress" a SET "status"='QUEUED',"lockedUntil"=${queuedLease},"updatedAt"=now() FROM "FinancialAccount" f
			 WHERE f."id"=a."financialAccountId" AND f."userId"=$1 AND ($2::text IS NULL OR f."id"=$2) AND a."status" NOT IN ('QUEUED','RUNNING')
			 AND (a."attemptedAt" IS NULL OR a."attemptedAt"<now()-interval '1 minute') RETURNING a."id"`,
			[userId, financialAccountId ?? null],
		);
		for (const row of rows) await enqueue(row.id, userId);
		return { queued: rows.length };
	});
}

/** Periodic read of every address, plus the leases a terminated worker or a lost delivery left behind. */
export async function enqueueDueChainSyncs() {
	await withRawTransaction(async () => {
		const rows = await queryRaw<{ id: string; userId: string }>(
			`WITH due AS (
			  SELECT a."id" FROM "CryptoAccountAddress" a
			  WHERE (a."status" IN ('QUEUED','RUNNING') AND a."lockedUntil"<now())
			  OR (a."status" NOT IN ('QUEUED','RUNNING') AND (a."attemptedAt" IS NULL OR a."attemptedAt"<now()-interval '3 hours'))
			  ORDER BY a."attemptedAt" NULLS FIRST LIMIT 100 FOR UPDATE SKIP LOCKED
			 ) UPDATE "CryptoAccountAddress" a SET "status"='QUEUED',"workerToken"=NULL,"lockedUntil"=${queuedLease} FROM due,"FinancialAccount" f
			 WHERE a."id"=due."id" AND f."id"=a."financialAccountId" RETURNING a."id",f."userId"`,
		);
		for (const row of rows) await enqueue(row.id, row.userId);
	});
}
export { enqueue as enqueueAddress };

export interface AddressView {
	id: string;
	financialAccountId: string;
	networkId: string;
	address: string;
	status: string;
	error: string | null;
	lastSyncedAt: string | null;
	supported: boolean;
}
export async function listAddresses(userId: string): Promise<AddressView[]> {
	const rows = await queryRaw<
		Record<string, unknown> &
			Omit<AddressView, "lastSyncedAt" | "supported"> & {
				chainId: string | null;
				coingeckoId: string | null;
				lastSyncedAt: Date | null;
			}
	>(
		`SELECT a."id",a."financialAccountId",a."networkId",a."address",a."status",a."error",a."lastSyncedAt",n."chainId",n."coingeckoId"
		 FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" JOIN "CryptoNetwork" n ON n."id"=a."networkId"
		 WHERE f."userId"=$1 ORDER BY n."normalizedName",a."createdAt",a."id"`,
		[userId],
	);
	return rows.map(row => ({
		address: row.address,
		error: row.error,
		financialAccountId: row.financialAccountId,
		id: row.id,
		lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
		networkId: row.networkId,
		status: row.status,
		supported:
			findExplorer({ chainId: row.chainId, coingeckoId: row.coingeckoId, id: row.networkId }) !== null,
	}));
}
