import { businessNow, financialDateKey } from "@zaimu/finance/time-zone";
import { ensureAccountAssetCatalog } from "~/modules/accounts/application/account-assets";
import { getAccountBalancesAtDates } from "~/modules/accounts/application/get-monetary-balances-at-dates";
import { affectedUsers, SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import { withProviderSlot } from "~/modules/financial-history/application/provider-slots";
import { attachCryptoHolding } from "~/modules/transactions/application/transaction-networks";
import type { EventEnvelope } from "~/shared/application/events";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { userEventBus } from "~/shared/infra/realtime";
import { executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { fromUnits, toUnits, truncateTo } from "../domain/decimal";
import { type ChainActivity, type ChainExplorer, ExplorerError } from "../domain/explorer";
import { feeIdentity, isTrade, NATIVE_CONTRACT, planMovements } from "../domain/records";
import { findExplorer } from "../infra/explorers";
import { enqueueAddress } from "./addresses";
import { type LedgerScope, ledgerScope, postFee, postMovement } from "./ledger";
import { type AddressScope, chainNetwork, loadAddress, lockChainWrites } from "./scope";
import { type TokenIdentity, tokenIdentity } from "./token-identity";

const lease = "now()+interval '3 minutes'";
/** A long history continues in a new message, so one wallet never holds the worker. */
const sliceMs = 5 * 60_000;

class LeaseLost extends Error {}

/** Everything one transaction did to the address, recorded once however often the explorer repeats it. */
async function recordActivity(
	address: AddressScope,
	ledger: LedgerScope,
	tokens: TokenIdentity,
	ownAddresses: ReadonlyMap<string, string>,
	activity: ChainActivity,
) {
	const occurredAt = new Date(activity.at);
	const movements = planMovements(activity);
	const trade = isTrade(chainNetwork(address), movements);
	const insert = async (
		identity: string,
		row: {
			direction: "IN" | "OUT";
			contract: string | null;
			symbol: string;
			tokenName: string;
			decimals: number | null;
			counterparty: string | null;
			amount: string;
			fee: string | null;
			assetCode: string | null;
			state: string;
			reason: string | null;
		},
	) => {
		const id = crypto.randomUUID();
		await executeRaw(
			`INSERT INTO "ChainSyncRecord" ("id","addressId","identity","hash","direction","contract","symbol","tokenName","decimals","counterparty","occurredAt","amount","fee","assetCode","state","reason")
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamp,$12::numeric,$13::numeric,$14,$15,$16)`,
			[
				id,
				address.id,
				identity.slice(0, 300),
				activity.hash,
				row.direction,
				row.contract,
				row.symbol.slice(0, 100),
				row.tokenName.slice(0, 200),
				row.decimals,
				row.counterparty,
				occurredAt.toISOString(),
				fromUnits(toUnits(row.amount)),
				row.fee && fromUnits(toUnits(row.fee)),
				row.assetCode,
				row.state,
				row.reason,
			],
		);
		return id;
	};
	let fee = activity.fee && toUnits(activity.fee) > 0n ? activity.fee : null;
	for (const movement of movements) {
		const { contract, name, symbol } = movement.token;
		const assetCode = tokens.resolve(contract);
		const internal =
			movement.counterparty !== null && ownAddresses.get(movement.counterparty) === address.accountId;
		const postable = Boolean(assetCode);
		const carried = postable && movement.direction === "OUT" ? fee : null;
		if (carried) fee = null;
		const [state, reason] = postable
			? ["POSTED", null]
			: internal
				? ["IGNORED", "INTERNAL"]
				: assetCode === undefined
					? ["REVIEW", "UNKNOWN_TOKEN"]
					: ["IGNORED", "TOKEN"];
		const id = await insert(movement.identity, {
			amount: movement.amount,
			assetCode: assetCode ?? null,
			contract,
			counterparty: movement.counterparty,
			decimals: movement.token.decimals,
			direction: movement.direction,
			fee: carried,
			reason: reason ?? null,
			state: state!,
			symbol,
			tokenName: name,
		});
		if (postable)
			await postMovement(ledger, {
				amount: movement.amount,
				assetCode: assetCode!,
				counterparty: movement.counterparty,
				direction: movement.direction,
				fee: carried,
				hash: activity.hash,
				id,
				internal,
				occurredAt,
				trade,
			});
	}
	if (!fee) return;
	const id = await insert(feeIdentity(activity.hash), {
		amount: fee,
		assetCode: ledger.nativeAsset,
		contract: null,
		counterparty: null,
		decimals: null,
		direction: "OUT",
		fee: null,
		reason: "FEE",
		state: "IGNORED",
		symbol: ledger.nativeAsset ?? NATIVE_CONTRACT,
		tokenName: "",
	});
	await postFee(ledger, { amount: fee, id, occurredAt });
}

/** Runs one write under the worker's lease, with the user's caches fenced. */
async function guarded<T>(address: AddressScope, token: string, write: () => Promise<T>) {
	return withWorkerCacheWrite(await affectedUsers(address.userId), SYNC_NAMESPACES, async () => {
		await lockChainWrites(address.userId);
		// The account may have been handed to another user since the run started.
		const [current] = await queryRaw<{ id: string }>(
			`SELECT a."id" FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" WHERE a."id"=$1 AND a."workerToken"=$2 AND a."status"='RUNNING' AND f."userId"=$3 FOR UPDATE OF a`,
			[address.id, token, address.userId],
		);
		if (!current) throw new LeaseLost();
		return write();
	});
}

async function importHistory(
	address: AddressScope,
	token: string,
	explorer: ChainExplorer,
	tokens: TokenIdentity,
) {
	const deadline = Date.now() + sliceMs;
	const ledger = ledgerScope(address, tokens.resolve(null) ?? null);
	for await (const page of explorer.activity(chainNetwork(address), address.address, address.cursor)) {
		await guarded(address, token, async () => {
			const known = await queryRaw<{ hash: string }>(
				`SELECT DISTINCT "hash" FROM "ChainSyncRecord" WHERE "addressId"=$1 AND "hash"=ANY($2::text[])`,
				[address.id, page.activities.map(activity => activity.hash)],
			);
			const own = await queryRaw<{ accountId: string; address: string }>(
				`SELECT a."address",a."financialAccountId" AS "accountId" FROM "CryptoAccountAddress" a JOIN "FinancialAccount" f ON f."id"=a."financialAccountId" WHERE f."userId"=$1 AND a."networkId"=$2`,
				[address.userId, address.networkId],
			);
			const recorded = new Set(known.map(row => row.hash));
			const ownAddresses = new Map(own.map(row => [row.address, row.accountId]));
			for (const activity of page.activities) {
				if (recorded.has(activity.hash)) continue;
				recorded.add(activity.hash);
				await recordActivity(address, ledger, tokens, ownAddresses, activity);
			}
			await executeRaw(
				`UPDATE "CryptoAccountAddress" SET "cursor"=$2,"lockedUntil"=${lease},"updatedAt"=now() WHERE "id"=$1`,
				[address.id, page.cursor],
			);
		});
		if (Date.now() > deadline) return false;
	}
	return true;
}

/**
 * The explorer's balance is the truth for a linked network. The ledger should already agree; what a history cannot
 * show (rebasing tokens, unread movements, unsupported fees) is settled by a balance adjustment today.
 */
async function reconcileBalances(
	address: AddressScope,
	token: string,
	explorer: ChainExplorer,
	tokens: TokenIdentity,
) {
	const wallets = await queryRaw<{ address: string; id: string; ready: boolean }>(
		`SELECT "id","address",("lastSyncedAt" IS NOT NULL AND "status"<>'FAILED') AS "ready" FROM "CryptoAccountAddress" WHERE "financialAccountId"=$1 AND "networkId"=$2`,
		[address.accountId, address.networkId],
	);
	// A sum missing one wallet would erase its coins; the last wallet to finish settles them all.
	if (wallets.some(wallet => wallet.id !== address.id && !wallet.ready)) return;
	const seen = await queryRaw<{ contract: string | null }>(
		`SELECT DISTINCT r."contract" FROM "ChainSyncRecord" r JOIN "CryptoAccountAddress" a ON a."id"=r."addressId" WHERE a."financialAccountId"=$1 AND a."networkId"=$2`,
		[address.accountId, address.networkId],
	);
	const assetByContract = new Map<string | null, string>();
	for (const contract of new Set([null, ...seen.map(row => row.contract)])) {
		const assetCode = tokens.resolve(contract);
		if (assetCode) assetByContract.set(contract, assetCode);
	}
	const contracts = [...assetByContract.keys()].filter(contract => contract !== null);
	const totals = new Map<string, bigint>();
	const unread = new Set<string>();
	for (const wallet of wallets) {
		const balances = new Map(
			(await explorer.balances(chainNetwork(address), wallet.address, contracts)).map(balance => [
				balance.contract,
				balance.amount,
			]),
		);
		for (const [contract, assetCode] of assetByContract) {
			const amount = balances.get(contract);
			if (amount === undefined) unread.add(assetCode);
			else totals.set(assetCode, (totals.get(assetCode) ?? 0n) + toUnits(amount));
		}
	}
	await guarded(address, token, async () => {
		const today = financialDateKey(businessNow(), address.timeZone);
		const ledger = new Map(
			(
				await getAccountBalancesAtDates(
					address.userId,
					[new Date(`${today}T00:00:00Z`)],
					[address.accountId],
				)
			)
				.filter(row => row.networkId === address.networkId)
				.map(row => [row.assetCode, row.balance]),
		);
		const decimals = new Map(
			(
				await queryRaw<{ code: string; decimals: number }>(
					`SELECT "code","decimals" FROM "Asset" WHERE "code"=ANY($1::text[])`,
					[[...totals.keys()]],
				)
			).map(row => [row.code, row.decimals]),
		);
		for (const [assetCode, total] of totals) {
			const balance = ledger.get(assetCode);
			// No holding means nothing of it was ever recorded: a zero balance is not worth declaring.
			if (unread.has(assetCode) || (balance === undefined && total === 0n)) continue;
			const precision = decimals.get(assetCode) ?? 18;
			const actual = truncateTo(total, precision);
			if (balance !== undefined && truncateTo(toUnits(balance), precision) === actual) continue;
			await declareBalance(address, assetCode, fromUnits(actual), today);
		}
	});
}

async function declareBalance(address: AddressScope, assetCode: string, balance: string, date: string) {
	await ensureAccountAssetCatalog(assetCode);
	await attachCryptoHolding(address.accountId, assetCode, address.networkId);
	await executeRaw(
		`INSERT INTO "BalanceAdjustment" ("id","userId","financialAccountId","assetCode","networkId","balance","date","updatedAt") VALUES ($1,$2,$3,$4,$5,$6::numeric,$7::date,now())
		 ON CONFLICT ("userId","financialAccountId","assetCode","networkId","date") DO UPDATE SET "balance"=EXCLUDED."balance","updatedAt"=now()`,
		[crypto.randomUUID(), address.userId, address.accountId, assetCode, address.networkId, balance, date],
	);
}

const finish = (id: string, token: string, status: string, error: string | null) =>
	executeRaw(
		`UPDATE "CryptoAccountAddress" SET "status"=$3::varchar,"error"=$4,"attemptedAt"=now(),"lastSyncedAt"=CASE WHEN $3::varchar='IDLE' THEN now() ELSE "lastSyncedAt" END,"lockedUntil"=NULL,"workerToken"=NULL,"updatedAt"=now() WHERE "id"=$1 AND "workerToken"=$2`,
		[id, token, status, error?.slice(0, 300) ?? null],
	);

export interface SyncDependencies {
	explorerOf: typeof findExplorer;
	identityOf: typeof tokenIdentity;
}
export async function syncAddress(
	addressId: string,
	{ explorerOf, identityOf }: SyncDependencies = { explorerOf: findExplorer, identityOf: tokenIdentity },
) {
	const token = crypto.randomUUID();
	const [claimed] = await queryRaw<{ id: string }>(
		`UPDATE "CryptoAccountAddress" SET "status"='RUNNING',"workerToken"=$2,"lockedUntil"=${lease},"updatedAt"=now() WHERE "id"=$1 AND ("status"<>'RUNNING' OR "lockedUntil"<now()) RETURNING "id"`,
		[addressId, token],
	);
	const address = claimed && (await loadAddress(addressId));
	if (!address) return;
	const network = chainNetwork(address);
	const explorer = explorerOf(network);
	const renewal = setInterval(() => {
		void executeRaw(
			`UPDATE "CryptoAccountAddress" SET "lockedUntil"=${lease} WHERE "id"=$1 AND "workerToken"=$2`,
			[addressId, token],
		).catch(() => undefined);
	}, 60_000);
	try {
		if (!explorer) {
			await finish(addressId, token, "UNSUPPORTED", null);
			return;
		}
		const tokens = await identityOf(address.userId, network);
		const done = await withProviderSlot(`chain:${explorer.id}`, 2, async () => {
			if (!(await importHistory(address, token, explorer, tokens))) return false;
			await reconcileBalances(address, token, explorer, tokens);
			return true;
		});
		if (done) await finish(addressId, token, "IDLE", null);
		else
			await withRawTransaction(async () => {
				await executeRaw(
					`UPDATE "CryptoAccountAddress" SET "status"='QUEUED',"workerToken"=NULL,"lockedUntil"=now()+interval '10 minutes' WHERE "id"=$1 AND "workerToken"=$2`,
					[addressId, token],
				);
				await enqueueAddress(addressId, address.userId);
			});
	} catch (error) {
		if (error instanceof LeaseLost) return;
		if (error instanceof Error && "retryAfterMs" in error) {
			// The source is busy with other wallets: the next scheduler tick queues this one again.
			await executeRaw(
				`UPDATE "CryptoAccountAddress" SET "status"='QUEUED',"workerToken"=NULL,"lockedUntil"=now() WHERE "id"=$1 AND "workerToken"=$2`,
				[addressId, token],
			);
			return;
		}
		if (!(error instanceof ExplorerError))
			console.error("Chain sync failed", error instanceof Error ? error.message : error);
		await finish(
			addressId,
			token,
			"FAILED",
			error instanceof ExplorerError
				? error.message
				: "Não foi possível sincronizar. Tentaremos de novo.",
		);
	} finally {
		clearInterval(renewal);
		await userEventBus
			.publish([address.userId], {
				aggregateId: addressId,
				aggregateType: "chainSync",
				eventType: "finished",
			})
			.catch(error => console.warn("Failed to publish chain sync", error));
	}
}

export const handleChainSync = (event: EventEnvelope) =>
	syncAddress((event.payload as { addressId: string }).addressId);
