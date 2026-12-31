import {
	type ChainActivity,
	type ChainBalance,
	type ChainExplorer,
	type ChainNetwork,
	type ChainPage,
	type ChainToken,
	ExplorerError,
} from "../../domain/explorer";
import { alignedWindows, type ListingPage, type Positioned, readPosition } from "./aligned-windows";
import {
	count,
	type ExplorerHttp,
	ExplorerOverloaded,
	instant,
	invalidResponse,
	isRaw,
	type Raw,
	raw,
	ResponseTooLarge,
	rows,
	text,
	units,
} from "./http";
import { formatUnits, NetMovements, tokenLabel } from "./net-movements";

type Kind = "tokentx" | "txlist" | "txlistinternal";
interface Row extends Positioned {
	kind: Kind;
	hash: string;
	data: Raw;
}

/** Chains whose Etherscan-compatible API on Routescan answered on 2026-12-31; the others say "chain not supported". */
const routescanChains = new Set([
	"1",
	"151",
	"288",
	"3011",
	"4337",
	"5000",
	"5566",
	"6900",
	"8021",
	"10507",
	"13322",
	"43111",
	"43114",
	"432204",
	"43419",
	"68414",
	"84358",
	"88888",
]);
/** Chains that stay on Routescan even with a key: Avalanche's main explorer is Routescan. */
const routescanOnly = new Set(["43114"]);
/** Calls per second allowed by each Etherscan V2 plan (https://etherscan.io/pricing). Unset means the free plan. */
const plans = {
	advanced: 20,
	free: 3,
	lite: 5,
	professional: 30,
	standard: 10,
} as const;
type Plan = keyof typeof plans;
/** Chains Etherscan V2 serves on the free plan, from GET https://api.etherscan.io/v2/chainlist. */
const freeChains = new Set([
	"1",
	"50",
	"51",
	"130",
	"1301",
	"137",
	"143",
	"146",
	"14601",
	"199",
	"252",
	"2523",
	"480",
	"4801",
	"988",
	"1029",
	"1328",
	"1329",
	"2201",
	"2741",
	"4326",
	"4352",
	"5000",
	"5003",
	"6343",
	"9745",
	"9746",
	"10143",
	"11155111",
	"42161",
	"421614",
	"42220",
	"43522",
	"560048",
	"59141",
	"59144",
	"737373",
	"747474",
	"80002",
	"80069",
	"80094",
	"11142220",
	"167000",
	"167013",
]);
/** Chains Etherscan sells only on paid plans, from the same list. */
const paidChains = new Set([
	"10",
	"56",
	"97",
	"100",
	"999",
	"4663",
	"5042",
	"8453",
	"84532",
	"11155420",
	"43114",
]);
const etherscanChains = new Set([...freeChains, ...paidChains]);
const planOf = (value: string | undefined): Plan => {
	const plan = value?.trim().toLowerCase();
	return plan && plan in plans ? (plan as Plan) : "free";
};
const nativeSymbols: Record<string, string> = {
	"1": "ETH",
	"10": "ETH",
	"56": "BNB",
	"100": "xDAI",
	"137": "POL",
	"143": "MON",
	"288": "ETH",
	"5000": "MNT",
	"8453": "ETH",
	"42161": "ETH",
	"43111": "ETH",
	"43114": "AVAX",
	"59144": "ETH",
	"68414": "NXPC",
	"534352": "ETH",
};
/** Blocks left out until final; also covers the lag between the indexes of the explorer. */
const confirmations: Record<string, number> = { "1": 64, "42161": 2400 };
const defaultConfirmations = 300;

const pageSize = 1000;
/** Etherscan never returns rows past this offset of a range. */
const resultWindow = 10_000;
/** Calls that run code with the caller's context and move no value themselves. */
const valuelessCalls = new Set(["callcode", "delegatecall", "staticcall"]);

const message = (body: unknown) =>
	isRaw(body)
		? [body.message, body.result, isRaw(body.error) ? body.error.message : null]
				.filter(part => typeof part === "string")
				.join(" ")
		: "";
/** The contract ran and refused the call, which Routescan reports with status 500. */
const reverted = (body: unknown) =>
	isRaw(body) &&
	isRaw(body.error) &&
	(String(body.error.code) === "3" || /revert|invalid opcode|out of gas/i.test(message(body)));
const busy = (body: unknown) =>
	isRaw(body) &&
	(body.status === "0" || "error" in body) &&
	/calls per sec|rate limit reached \(|^NOTOK Max rate limit|timeout|temporarily|server too busy/i.test(
		message(body),
	);

/** Etherscan V2 while the configured plan covers the chain; otherwise the Etherscan-compatible API of Routescan where it answers. */
export class EvmExplorer implements ChainExplorer {
	readonly id = "evm";
	private readonly decimals = new Map<string, number | null>();
	private readonly plan: Plan;
	private readonly etherscanSpacingMs: number;

	constructor(
		private readonly http: ExplorerHttp,
		private readonly env: Record<string, string | undefined> = process.env,
	) {
		this.plan = planOf(env.ETHERSCAN_PLAN);
		this.etherscanSpacingMs = Math.ceil(1000 / plans[this.plan]);
	}

	supports(network: ChainNetwork): boolean {
		const { chainId } = network;
		if (!chainId) return false;
		return this.etherscanKey(chainId) !== null || routescanChains.has(chainId);
	}

	/** The Etherscan key to use for the chain, or null when the service or the configured plan does not cover it. */
	private etherscanKey(chainId: string): string | null {
		const key = this.env.ETHERSCAN_API_KEY;
		if (!key || !etherscanChains.has(chainId)) return null;
		if (this.plan === "free" && paidChains.has(chainId)) return null;
		return key;
	}

	async *activity(
		network: ChainNetwork,
		address: string,
		cursor: string | null,
	): AsyncGenerator<ChainPage> {
		const chainId = this.chainId(network);
		const owner = address.toLowerCase();
		const from = readPosition(cursor);
		const head = count(await this.proxy(chainId, { action: "eth_blockNumber" }));
		const final = head - (confirmations[chainId] ?? defaultConfirmations);
		const kinds: Kind[] = ["txlist", "txlistinternal", "tokentx"];
		const reads = kinds.map(
			kind => (start: number, end: number, next: string | null) =>
				this.listing(chainId, owner, kind, start, end, Number(next ?? 0)),
		);
		for await (const window of alignedWindows(reads, from, final))
			yield {
				activities: await this.activities(chainId, owner, window.rows),
				cursor: String(window.through + 1),
			};
	}

	async balances(
		network: ChainNetwork,
		address: string,
		contracts: readonly string[],
	): Promise<ChainBalance[]> {
		const chainId = this.chainId(network);
		const account = { address, module: "account", tag: "latest" };
		const native = units(await this.result(chainId, { ...account, action: "balance" }));
		const balances: ChainBalance[] = [{ amount: formatUnits(native, 18), contract: null }];
		for (const contract of contracts) {
			const decimals = await this.tokenDecimals(chainId, contract);
			if (decimals === null) continue;
			const amount = units(
				await this.result(chainId, { ...account, action: "tokenbalance", contractaddress: contract }),
			);
			balances.push({ amount: formatUnits(amount, decimals), contract });
		}
		return balances;
	}

	private chainId(network: ChainNetwork): string {
		if (!network.chainId || !this.supports(network))
			throw new ExplorerError("Sincronização indisponível para esta rede neste servidor", false);
		return network.chainId;
	}

	private request(chainId: string, params: Record<string, string>): Promise<unknown> {
		// Avalanche's main explorer is Routescan; elsewhere Etherscan wins when the configured plan covers
		// the chain, and Routescan serves the chains Etherscan does not.
		const key = routescanOnly.has(chainId) ? null : this.etherscanKey(chainId);
		const query = new URLSearchParams(
			key === null ? params : { ...params, apikey: key, chainid: chainId },
		);
		const base =
			key === null
				? `https://api.routescan.io/v2/network/mainnet/evm/${encodeURIComponent(chainId)}/etherscan/api`
				: "https://api.etherscan.io/v2/api";
		return this.http.json(`${base}?${query}`, {
			busy,
			settled: reverted,
			spacingMs: key === null ? 500 : this.etherscanSpacingMs,
		});
	}

	private async result(chainId: string, params: Record<string, string>): Promise<unknown> {
		const body = raw(await this.request(chainId, params));
		if (body.status === "1") return body.result;
		const reason = message(body);
		if (/^No .*found/i.test(reason)) return [];
		throw this.failure(reason);
	}

	private async proxy(chainId: string, params: Record<string, string>): Promise<unknown> {
		const body = raw(await this.request(chainId, { ...params, module: "proxy" }));
		if (body.status === "0") throw this.failure(message(body));
		if (reverted(body)) return null;
		if (body.error) throw invalidResponse();
		return body.result;
	}

	/** Only known reasons reach the message: the original text could echo the request. */
	private failure(reason: string): ExplorerError {
		if (/upgrade|api plan|not supported for this chain/i.test(reason))
			return new ExplorerError(
				"Esta rede exige um plano pago da Etherscan, que não está configurado neste servidor",
				false,
			);
		if (/daily|rate limit/i.test(reason))
			return new ExplorerError("Limite de consultas do explorador atingido. Tente mais tarde.", true);
		if (/api key/i.test(reason))
			return new ExplorerError("A chave do explorador da rede é inválida neste servidor", false);
		if (/chain/i.test(reason))
			return new ExplorerError("O explorador configurado não cobre esta rede", false);
		return new ExplorerError("O explorador da rede recusou a consulta", false);
	}

	private async listing(
		chainId: string,
		address: string,
		kind: Kind,
		from: number,
		to: number,
		offset: number,
	): Promise<ListingPage<Row>> {
		// Calldata can make a page huge, and a cold page slow. Halving keeps the offset a multiple of the size.
		for (let size = pageSize; ; size /= 2) {
			if (offset + size > resultWindow)
				throw new ExplorerError("Um bloco desta rede tem transações demais para o explorador", false);
			let result: unknown;
			try {
				result = await this.result(chainId, {
					action: kind,
					address,
					endblock: String(to),
					module: "account",
					offset: String(size),
					page: String(offset / size + 1),
					sort: "asc",
					startblock: String(from),
				});
			} catch (error) {
				const heavy = error instanceof ResponseTooLarge || error instanceof ExplorerOverloaded;
				if (heavy && size > 125) continue;
				throw error;
			}
			const page = rows(result).map(data => ({
				data,
				hash: text(data.hash).toLowerCase(),
				kind,
				position: count(data.blockNumber),
			}));
			return { next: page.length >= size ? String(offset + size) : null, rows: page };
		}
	}

	private async activities(chainId: string, address: string, list: Row[]): Promise<ChainActivity[]> {
		const symbol = nativeSymbols[chainId] ?? "NATIVE";
		const native: ChainToken = { contract: null, decimals: 18, name: symbol, symbol };
		const transactions = new Map<
			string,
			{ activity: ChainActivity; index: number; net: NetMovements; position: number }
		>();
		for (const { data, hash, kind, position } of list) {
			let entry = transactions.get(hash);
			if (!entry) {
				const at = instant(count(data.timeStamp) * 1000);
				entry = {
					activity: { at, failed: false, fee: null, hash, movements: [] },
					index: 0,
					net: new NetMovements(),
					position,
				};
				transactions.set(hash, entry);
			}
			if (data.transactionIndex) entry.index = count(data.transactionIndex);
			const from = text(data.from).toLowerCase();
			const to = (text(data.to) || text(data.contractAddress ?? "")).toLowerCase();
			const value = units(data.value);
			if (kind === "txlist") {
				entry.activity.failed = data.isError === "1" || data.txreceipt_status === "0";
				if (from === address) entry.activity.fee = formatUnits(transactionFee(data), 18);
				entry.net.transfer(native, address, from, to, value);
			} else if (kind === "txlistinternal") {
				if (data.isError !== "1" && !valuelessCalls.has(String(data.type)))
					entry.net.transfer(native, address, from, to, value);
			} else if (value && !data.tokenID && (from === address || to === address)) {
				// Zero-value transfers can be forged in the name of any address (address poisoning).
				entry.net.transfer(await this.token(chainId, data), address, from, to, value);
			}
		}
		return [...transactions.values()]
			.sort((a, b) => a.position - b.position || a.index - b.index)
			.map(({ activity, net }) => ({ ...activity, movements: activity.failed ? [] : net.list() }))
			.filter(activity => activity.fee !== null || activity.movements.length);
	}

	private async token(chainId: string, data: Raw): Promise<ChainToken> {
		const contract = text(data.contractAddress).toLowerCase();
		const declared = String(data.tokenDecimal ?? "");
		// Routescan reports unread metadata as zero decimals without a symbol: the contract has the answer.
		const known = declared !== "" && (declared !== "0" || data.tokenSymbol);
		const decimals = known ? count(declared) : await this.tokenDecimals(chainId, contract);
		if (decimals !== null && decimals > 255) throw invalidResponse();
		return {
			contract,
			decimals: decimals ?? 0,
			name: tokenLabel(data.tokenName, contract),
			symbol: tokenLabel(data.tokenSymbol, contract),
		};
	}

	/** Null when the contract declares none. */
	private async tokenDecimals(chainId: string, contract: string): Promise<number | null> {
		const key = `${chainId}:${contract}`;
		const cached = this.decimals.get(key);
		if (cached !== undefined) return cached;
		const result = await this.proxy(chainId, {
			action: "eth_call",
			data: "0x313ce567",
			tag: "latest",
			to: contract,
		});
		const value = typeof result === "string" && /^0x[0-9a-f]{64}$/i.test(result) ? BigInt(result) : null;
		const decimals = value === null || value > 255n ? null : Number(value);
		this.decimals.set(key, decimals);
		return decimals;
	}
}

/** Rollups charge the publication on Ethereum apart from gas, under a name that varies by explorer. */
function transactionFee(data: Raw): bigint {
	const gas = units(data.gasUsed) * units(data.gasPrice);
	const publication = data.L1FeesPaid ?? data.l1FeesPaid ?? data.L1Fee ?? data.l1Fee;
	return publication ? gas + units(publication) : gas;
}
