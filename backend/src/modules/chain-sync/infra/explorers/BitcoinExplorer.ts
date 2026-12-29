import { chainFamily } from "../../domain/address";
import {
	type ChainActivity,
	type ChainBalance,
	type ChainExplorer,
	type ChainNetwork,
	type ChainPage,
	type ChainToken,
	ExplorerError,
} from "../../domain/explorer";
import { readPosition } from "./aligned-windows";
import { count, type ExplorerHttp, instant, invalidResponse, type Raw, raw, rows, text, units } from "./http";
import { formatUnits, NetMovements } from "./net-movements";

const base = "https://mempool.space/api";
const token: ChainToken = { contract: null, decimals: 8, name: "Bitcoin", symbol: "BTC" };
const confirmations = 6;
const listingPage = 25;
const activitiesPerPage = 100;
/** Larger histories belong to services, not to a personal wallet. */
const maxRequests = 800;

/**
 * The listing only goes newest first, so the walk back to the cursor finishes before anything is emitted;
 * an interrupted walk stores nothing and restarts. Pages then ascend and end at block borders.
 */
export class BitcoinExplorer implements ChainExplorer {
	readonly id = "mempool-space";
	constructor(private readonly http: ExplorerHttp) {}

	supports(network: ChainNetwork): boolean {
		return chainFamily(network) === "bitcoin";
	}

	async *activity(
		_network: ChainNetwork,
		address: string,
		cursor: string | null,
	): AsyncGenerator<ChainPage> {
		const from = readPosition(cursor);
		const final = count(await this.get("/blocks/tip/height")) - confirmations + 1;
		if (final < from) return;
		const blocks = await this.walk(address, from, final);
		let activities: ChainActivity[] = [];
		for (const { height, list } of blocks) {
			activities.push(...list);
			if (activities.length < activitiesPerPage) continue;
			yield { activities, cursor: String(height + 1) };
			activities = [];
		}
		yield { activities, cursor: String(final + 1) };
	}

	async balances(_network: ChainNetwork, address: string): Promise<ChainBalance[]> {
		const stats = raw(raw(await this.get(`/address/${address}`)).chain_stats);
		const balance = units(stats.funded_txo_sum) - units(stats.spent_txo_sum);
		return [{ amount: formatUnits(balance, token.decimals), contract: null }];
	}

	private get(path: string) {
		return this.http.json(`${base}${path}`, { spacingMs: 500 });
	}

	/** Blocks from `from` to `final`, oldest first. */
	private async walk(address: string, from: number, final: number) {
		const total = count(raw(raw(await this.get(`/address/${address}`)).chain_stats).tx_count);
		const blocks: { height: number; list: ChainActivity[] }[] = [];
		const seen = new Set<string>();
		let last = "";
		for (let request = 0; ; request++) {
			if (request === maxRequests)
				throw new ExplorerError("O histórico deste endereço é grande demais para sincronizar", false);
			const page = rows(await this.get(`/address/${address}/txs/chain${last && `/${last}`}`));
			for (const transaction of page) {
				const id = text(transaction.txid);
				if (seen.has(id)) throw invalidResponse();
				seen.add(id);
				last = id;
				const status = raw(transaction.status);
				const height = count(status.block_height);
				if (height > final) continue;
				if (height < from) return blocks.reverse();
				let block = blocks.at(-1);
				if (block && block.height < height) throw invalidResponse();
				if (block?.height !== height) {
					block = { height, list: [] };
					blocks.push(block);
				}
				const activity = bitcoinActivity(transaction, address, count(status.block_time));
				if (activity) block!.list.unshift(activity);
			}
			if (page.length >= listingPage) continue;
			// The listing ended early: a reorganization dropped the anchor. Accepting it would skip history.
			if (seen.size < total) throw invalidResponse();
			return blocks.reverse();
		}
	}
}

/**
 * Net effect on one address. The fee belongs to who funds the inputs, in proportion to the funding: an address
 * that funds everything pays it all, and two addresses of one wallet never count it twice. The movement is what
 * remains, so movement minus fee is always the exact change of balance.
 */
export function bitcoinActivity(transaction: Raw, address: string, time: number): ChainActivity | null {
	const inputs = rows(transaction.vin).map(input => (input.prevout ? raw(input.prevout) : null));
	const outputs = rows(transaction.vout);
	const sum = (list: (Raw | null)[]) =>
		list.reduce((total, item) => total + (item ? units(item.value) : 0n), 0n);
	const owned = (item: Raw | null) => item?.scriptpubkey_address === address;
	const funded = sum(inputs.filter(owned));
	const received = sum(outputs.filter(owned));
	const fee = funded ? (units(transaction.fee) * funded) / sum(inputs) : 0n;
	const net = new NetMovements();
	const amount = received - funded + fee;
	const others = new Set(
		(amount < 0n ? outputs.filter(output => units(output.value) > 0n) : inputs)
			.filter(item => !owned(item))
			.map(item => item?.scriptpubkey_address),
	);
	const [only] = others;
	net.add(token, others.size === 1 && typeof only === "string" ? only : null, amount);
	const movements = net.list();
	if (!funded && !movements.length) return null;
	return {
		at: instant(time * 1000),
		failed: false,
		fee: funded ? formatUnits(fee, token.decimals) : null,
		hash: text(transaction.txid),
		movements,
	};
}
