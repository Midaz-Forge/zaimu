import { chainFamily, tronAccountHex, tronAddress } from "../../domain/address";
import type {
	ChainActivity,
	ChainBalance,
	ChainExplorer,
	ChainNetwork,
	ChainPage,
	ChainToken,
} from "../../domain/explorer";
import { alignedWindows, type ListingPage, type Positioned, readPosition } from "./aligned-windows";
import {
	count,
	type ExplorerHttp,
	instant,
	invalidResponse,
	isRaw,
	type Raw,
	raw,
	rows,
	text,
	units,
} from "./http";
import { formatUnits, NetMovements, tokenLabel } from "./net-movements";

type Kind = "internal-transactions" | "transactions" | "transactions/trc20";
interface Row extends Positioned {
	kind: Kind;
	data: Raw;
}

const base = "https://api.trongrid.io";
const native: ChainToken = { contract: null, decimals: 6, name: "TRON", symbol: "TRX" };
/** Kept behind the solidified block, because the event index follows the transactions. */
const indexingMarginMs = 60_000;
/** TronGrid limits usage in credits per second: 300 without a key and 500 on a free keyed account. */
const keylessBudget = 300;
const keyedBudget = 500;
/** Largest single request, from `/v1/accounts/{address}`. */
const largestCost = 255;
/** Credits each endpoint charges per request (https://www.trongrid.io/creditCosts). */
function credits(path: string): number {
	const pathname = path.split("?")[0]!;
	if (pathname === "/walletsolidity/getnowblock" || pathname === "/wallet/triggerconstantcontract")
		return 80;
	if (pathname.endsWith("/transactions/trc20")) return 200;
	if (pathname.endsWith("/internal-transactions") || pathname.endsWith("/transactions")) return 160;
	return largestCost;
}
/** Two requests fit in one second only if even pairing this one with the costliest endpoint stays in budget. */
function pacingMs(path: string, budget: number): number {
	const cost = credits(path);
	return cost * 2 > budget || cost + largestCost > budget ? 1000 : 500;
}
/** TronGrid answers 429 without Retry-After; the suspension length is in the body. */
const suspensionMs = (text: string) => {
	const match = /suspended for (\d+) s/.exec(text);
	return match ? Number(match[1]) * 1000 : undefined;
};

const party = (value: unknown) => (typeof value === "string" ? (tronAddress(value) ?? "") : "");
const optionalUnits = (value: unknown) => (value === undefined || value === null ? 0n : units(value));

/** Positions are block times: the listings have no common block number, and all filter by time. */
export class TronExplorer implements ChainExplorer {
	readonly id = "trongrid";
	private readonly decimals = new Map<string, number>();

	constructor(
		private readonly http: ExplorerHttp,
		private readonly env: Record<string, string | undefined> = process.env,
	) {}

	supports(network: ChainNetwork): boolean {
		return chainFamily(network) === "tron";
	}

	async *activity(
		_network: ChainNetwork,
		address: string,
		cursor: string | null,
	): AsyncGenerator<ChainPage> {
		const from = readPosition(cursor);
		const block = raw(await this.request("/walletsolidity/getnowblock", {}));
		const final = count(raw(raw(block.block_header).raw_data).timestamp) - indexingMarginMs;
		const kinds: Kind[] = ["transactions", "internal-transactions", "transactions/trc20"];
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
		const [account] = rows(raw(await this.request(`/v1/accounts/${address}`)).data);
		const balances: ChainBalance[] = [
			{ amount: formatUnits(account ? ownedTrx(account) : 0n, native.decimals), contract: null },
		];
		const owner = tronAccountHex(address)?.padStart(64, "0");
		for (const contract of contracts) {
			const decimals = await this.tokenDecimals(contract);
			const amount = owner ? await this.call(contract, "balanceOf(address)", owner) : null;
			if (decimals === null || amount === null) continue;
			balances.push({ amount: formatUnits(amount, decimals), contract });
		}
		return balances;
	}

	private request(path: string, body?: unknown) {
		const key = this.env.TRONGRID_API_KEY;
		return this.http.json(`${base}${path}`, {
			body,
			headers: key ? { "TRON-PRO-API-KEY": key } : undefined,
			retryAfterMs: suspensionMs,
			spacingMs: pacingMs(path, key ? keyedBudget : keylessBudget),
		});
	}

	private async listing(
		address: string,
		kind: Kind,
		from: number,
		to: number,
		next: string | null,
	): Promise<ListingPage<Row>> {
		const query = new URLSearchParams({
			limit: "200",
			max_timestamp: String(to),
			min_timestamp: String(from),
			only_confirmed: "true",
			order_by: "block_timestamp,asc",
			...(kind === "transactions" ? { search_internal: "false" } : {}),
			...(next ? { fingerprint: next } : {}),
		});
		const body = raw(await this.request(`/v1/accounts/${address}/${kind}?${query}`));
		if (body.success !== true) throw invalidResponse();
		const fingerprint = isRaw(body.meta) ? body.meta.fingerprint : null;
		return {
			next: typeof fingerprint === "string" && fingerprint ? fingerprint : null,
			rows: rows(body.data).map(data => ({ data, kind, position: count(data.block_timestamp) })),
		};
	}

	private async activities(address: string, list: Row[]): Promise<ChainActivity[]> {
		const transactions = new Map<string, { activity: ChainActivity; net: NetMovements }>();
		// The sort is stable, so the transactions of a block keep the order of the listing.
		for (const { data, kind, position } of [...list].sort((a, b) => a.position - b.position)) {
			const hash = text(data.txID ?? data.tx_id ?? data.transaction_id);
			let entry = transactions.get(hash);
			if (!entry) {
				const at = instant(position);
				entry = {
					activity: { at, failed: false, fee: null, hash, movements: [] },
					net: new NetMovements(),
				};
				transactions.set(hash, entry);
			}
			const { activity, net } = entry;
			if (kind === "transactions") {
				const [contract] = rows(raw(data.raw_data).contract);
				const [result] = Array.isArray(data.ret) ? rows(data.ret) : [];
				const value = raw(raw(raw(contract).parameter).value);
				const owner = party(value.owner_address);
				// Plain transfers may omit the result; when present, anything but success reverted.
				activity.failed = Boolean(result?.contractRet) && result?.contractRet !== "SUCCESS";
				if (owner === address)
					activity.fee = formatUnits(optionalUnits(result?.fee), native.decimals);
				const type = contract?.type;
				if (type === "TransferContract")
					net.transfer(native, address, owner, party(value.to_address), units(value.amount));
				else if (type === "TriggerSmartContract")
					net.transfer(
						native,
						address,
						owner,
						party(value.contract_address),
						optionalUnits(value.call_value),
					);
				else if (type === "WithdrawBalanceContract" && owner === address)
					net.add(native, null, optionalUnits(data.withdraw_amount));
			} else if (kind === "internal-transactions") {
				const detail = raw(data.data);
				// The unnamed value is TRX; the others are legacy TRC-10 tokens.
				const value = isRaw(detail.call_value) ? optionalUnits(detail.call_value._) : 0n;
				if (detail.rejected !== true)
					net.transfer(native, address, party(data.from_address), party(data.to_address), value);
			} else if (data.type === "Transfer") {
				const value = units(data.value);
				const from = party(data.from);
				const to = party(data.to);
				// Zero-value transfers can be forged in the name of any address (address poisoning).
				if (value && (from === address || to === address))
					net.transfer(await this.token(raw(data.token_info)), address, from, to, value);
			}
		}
		return [...transactions.values()]
			.map(({ activity, net }) => ({ ...activity, movements: activity.failed ? [] : net.list() }))
			.filter(activity => activity.fee !== null || activity.movements.length);
	}

	private async token(info: Raw): Promise<ChainToken> {
		const contract = text(info.address);
		const decimals =
			info.decimals === undefined || info.decimals === null
				? ((await this.tokenDecimals(contract)) ?? 0)
				: count(info.decimals);
		if (decimals > 255) throw invalidResponse();
		return {
			contract,
			decimals,
			name: tokenLabel(info.name, contract),
			symbol: tokenLabel(info.symbol, contract),
		};
	}

	private async tokenDecimals(contract: string): Promise<number | null> {
		const cached = this.decimals.get(contract);
		if (cached !== undefined) return cached;
		const result = await this.call(contract, "decimals()");
		if (result === null || result > 255n) return null;
		this.decimals.set(contract, Number(result));
		return Number(result);
	}

	/** Read-only contract call; null when it answers nothing. */
	private async call(contract: string, selector: string, parameter?: string): Promise<bigint | null> {
		const body = raw(
			await this.request("/wallet/triggerconstantcontract", {
				contract_address: contract,
				function_selector: selector,
				// The caller is irrelevant to a read, so the zero address keeps the user's out of it.
				owner_address: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
				parameter,
				visible: true,
			}),
		);
		const value = Array.isArray(body.constant_result) ? body.constant_result[0] : null;
		return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value) ? BigInt(`0x${value}`) : null;
	}
}

/** Staking moves nothing in the activity, so staked, delegated and unstaking TRX still count as owned. */
function ownedTrx(account: Raw): bigint {
	const resource: Raw = isRaw(account.account_resource) ? account.account_resource : {};
	const energy: Raw = isRaw(resource.frozen_balance_for_energy) ? resource.frozen_balance_for_energy : {};
	const list = (value: unknown) => (value === undefined || value === null ? [] : rows(value));
	return [
		account.balance,
		account.delegated_frozenV2_balance_for_bandwidth,
		account.delegated_frozen_balance_for_bandwidth,
		resource.delegated_frozenV2_balance_for_energy,
		resource.delegated_frozen_balance_for_energy,
		energy.frozen_balance,
		...list(account.frozen).map(item => item.frozen_balance),
		...list(account.frozenV2).map(item => item.amount),
		...list(account.unfrozenV2).map(item => item.unfreeze_amount),
	].reduce<bigint>((total, value) => total + optionalUnits(value), 0n);
}
