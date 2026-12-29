import { chainFamily } from "../../domain/address";
import type {
	ChainActivity,
	ChainBalance,
	ChainExplorer,
	ChainNetwork,
	ChainPage,
	ChainToken,
} from "../../domain/explorer";
import { alignedWindows, type ListingPage, type Positioned, readPosition } from "./aligned-windows";
import { count, type ExplorerHttp, instant, invalidResponse, type Raw, raw, rows, text, units } from "./http";
import { formatUnits, NetMovements } from "./net-movements";

type Kind = "effects" | "payments" | "transactions";
interface Row extends Positioned {
	kind: Kind;
	/** Total order of the transaction in the chain. */
	transaction: bigint;
	/** Total order of the operation; the one of the transaction itself in `transactions`. */
	operation: bigint;
	data: Raw;
}

const base = "https://horizon.stellar.org";
const decimals = 7;
const native: ChainToken = { contract: null, decimals, name: "Stellar Lumens", symbol: "XLM" };
const pageSize = 200;
/** Ledgers are final when closed; the margin covers replicas of the API that are behind. */
const replicaMargin = 12;

/** Horizon amounts are decimals with up to seven digits. */
function stroops(value: unknown): bigint {
	const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text(value));
	if (!match) throw invalidResponse();
	return BigInt(match[1]! + (match[2] ?? "").padEnd(decimals, "0"));
}

function issued(contract: string): ChainToken {
	const [code = contract] = contract.split(":");
	return { contract, decimals, name: code, symbol: code };
}

/** `prefix` tells apart the two assets of a trade. */
function asset(data: Raw, prefix = ""): ChainToken {
	if (data[`${prefix}asset_type`] === "native") return native;
	return issued(`${text(data[`${prefix}asset_code`])}:${text(data[`${prefix}asset_issuer`])}`);
}

/**
 * Effects are the source of the amounts, because they also cover trades, merges and contract calls. Payments
 * only name the counterparty, and transactions bring the hash, the fee and the failures.
 */
export class StellarExplorer implements ChainExplorer {
	readonly id = "horizon";
	constructor(private readonly http: ExplorerHttp) {}

	supports(network: ChainNetwork): boolean {
		return chainFamily(network) === "stellar";
	}

	async *activity(
		_network: ChainNetwork,
		address: string,
		cursor: string | null,
	): AsyncGenerator<ChainPage> {
		const root = raw(await this.get("/"));
		// The public server keeps about a year of history: older ledgers cannot be read at all.
		const from = Math.max(readPosition(cursor), count(root.history_elder_ledger));
		const final = count(root.history_latest_ledger) - replicaMargin;
		const kinds: Kind[] = ["transactions", "effects", "payments"];
		const reads = kinds.map(
			kind => (start: number, end: number, next: string | null) =>
				this.listing(address, kind, start, end, next),
		);
		for await (const window of alignedWindows(reads, from, final))
			yield {
				activities: await this.activities(address, window.rows),
				cursor: String(window.through + 1),
			};
	}

	async balances(
		_network: ChainNetwork,
		address: string,
		contracts: readonly string[],
	): Promise<ChainBalance[]> {
		const account = await this.get(`/accounts/${address}`);
		const amounts = new Map<string | null, bigint>();
		// An account without funds does not exist in the ledger.
		for (const line of account === null ? [] : rows(raw(account).balances))
			if (line.asset_type !== "liquidity_pool_shares")
				amounts.set(asset(line).contract, stroops(line.balance));
		return [null, ...contracts].map(contract => ({
			amount: formatUnits(amounts.get(contract) ?? 0n, decimals),
			contract,
		}));
	}

	private get(path: string) {
		return this.http.json(`${base}${path}`, { optional: true, spacingMs: 250 });
	}

	private async listing(
		address: string,
		kind: Kind,
		from: number,
		to: number,
		next: string | null,
	): Promise<ListingPage<Row>> {
		const query = new URLSearchParams({
			// Exclusive: the last possible identifier of the previous ledger.
			cursor: next ?? String((BigInt(from) << 32n) - 1n),
			limit: String(pageSize),
			order: "asc",
			...(kind === "transactions" ? { include_failed: "true" } : {}),
		});
		const body = await this.get(`/accounts/${address}/${kind}?${query}`);
		if (body === null) return { next: null, rows: [] };
		const page = rows(raw(raw(body)._embedded).records).map(data => {
			// Ledger (32 bits), transaction (20) and operation (12); effects append their own index.
			const operation = units(text(data.paging_token).split("-")[0]);
			return {
				data,
				kind,
				operation,
				position: Number(operation >> 32n),
				transaction: operation & ~0xfffn,
			};
		});
		const inside = page.filter(row => row.position <= to);
		const ended = page.length < pageSize || inside.length < page.length;
		return { next: ended ? null : text(page.at(-1)!.data.paging_token), rows: inside };
	}

	private async activities(address: string, list: Row[]): Promise<ChainActivity[]> {
		const transactions = new Map<bigint, { data: Raw | null; effects: Row[] }>();
		const payments = new Map<bigint, Raw>();
		for (const row of list) {
			if (row.kind === "payments") {
				payments.set(row.operation, row.data);
				continue;
			}
			let entry = transactions.get(row.transaction);
			if (!entry) {
				entry = { data: null, effects: [] };
				transactions.set(row.transaction, entry);
			}
			if (row.kind === "transactions") entry.data = row.data;
			else entry.effects.push(row);
		}
		const activities: ChainActivity[] = [];
		for (const [, entry] of [...transactions].sort(([a], [b]) => (a < b ? -1 : 1))) {
			const net = new NetMovements();
			for (const effect of entry.effects)
				applyEffect(net, effect.data, address, payments.get(effect.operation));
			const movements = net.list();
			const paid = entry.data?.fee_account === address;
			if (!paid && !movements.length) continue;
			// Defensive: an effect whose transaction is not listed under the account still has its operation.
			const data = entry.data ?? raw(await this.get(`/operations/${entry.effects[0]!.operation}`));
			activities.push({
				at: instant(Date.parse(text(data.created_at))),
				failed: entry.data?.successful === false,
				fee: paid ? formatUnits(units(data.fee_charged), decimals) : null,
				hash: text(data.hash ?? data.transaction_hash),
				movements,
			});
		}
		return activities;
	}
}

function applyEffect(net: NetMovements, effect: Raw, address: string, payment: Raw | undefined) {
	const other = [payment?.from, payment?.to, payment?.funder, payment?.account, payment?.into].find(
		party => typeof party === "string" && party !== address,
	);
	const counterparty = typeof other === "string" ? other : null;
	switch (effect.type) {
		case "account_created":
			net.add(native, counterparty, stroops(effect.starting_balance));
			break;
		case "account_credited":
			net.add(asset(effect), counterparty, stroops(effect.amount));
			break;
		case "account_debited":
			net.add(asset(effect), counterparty, -stroops(effect.amount));
			break;
		case "trade": {
			// Whoever sends a path payment also gets its trades, already included in the debit and the credit.
			if (String(payment?.type).startsWith("path_payment") && payment?.from === address) break;
			const seller =
				typeof effect.seller === "string" && effect.seller !== address ? effect.seller : null;
			net.add(asset(effect, "sold_"), seller, -stroops(effect.sold_amount));
			net.add(asset(effect, "bought_"), seller, stroops(effect.bought_amount));
			break;
		}
		case "liquidity_pool_deposited":
		case "liquidity_pool_withdrew": {
			const deposited = effect.type === "liquidity_pool_deposited";
			for (const reserve of rows(deposited ? effect.reserves_deposited : effect.reserves_received)) {
				const token = reserve.asset === "native" ? native : issued(text(reserve.asset));
				net.add(token, null, deposited ? -stroops(reserve.amount) : stroops(reserve.amount));
			}
			break;
		}
	}
}
