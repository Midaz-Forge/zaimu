import { expect, test } from "bun:test";
import type { ExplorerError } from "../../domain/explorer";
import { EvmExplorer } from "./EvmExplorer";
import { collect, fakeHttp, type FakeRequest, summary } from "./fixtures";
import type { ExplorerHttpOptions } from "./http";

const me = "0x00000000000000000000000000000000000000aa";
const bob = "0x00000000000000000000000000000000000000bb";
const router = "0x00000000000000000000000000000000000000cc";
const usdc = "0x00000000000000000000000000000000000000dd";
const ethereum = { chainId: "1", coingeckoId: "ethereum", id: "crypto-network-ethereum" };
const base = { chainId: "8453", coingeckoId: "base", id: "crypto-network-base" };
const henesys = { chainId: "68414", coingeckoId: "henesys", id: "crypto-network-henesys" };

type Data = Record<string, string>;
const common = (block: number, hash: string, data: Data) => ({
	blockNumber: String(block),
	contractAddress: "",
	from: me,
	hash,
	timeStamp: String(1_700_000_000 + block),
	to: bob,
	value: "0",
	...data,
});
const tx = (block: number, hash: string, data: Data = {}) =>
	common(block, hash, {
		gasPrice: "1000000000",
		gasUsed: "21000",
		isError: "0",
		transactionIndex: "0",
		txreceipt_status: "1",
		...data,
	});
const internal = (block: number, hash: string, data: Data) =>
	common(block, hash, { isError: "0", type: "call", ...data });
const token = (block: number, hash: string, data: Data) =>
	common(block, hash, {
		contractAddress: usdc,
		tokenDecimal: "6",
		tokenName: "USD Coin",
		tokenSymbol: "USDC",
		transactionIndex: "0",
		...data,
	});

interface Chain {
	txlist?: Data[];
	txlistinternal?: Data[];
	tokentx?: Data[];
}
const word = (value: number) => `0x${value.toString(16).padStart(64, "0")}`;
function explorer(
	chain: Chain,
	env: Record<string, string> = {},
	override?: (r: FakeRequest) => unknown,
	httpOptions?: ExplorerHttpOptions,
) {
	const fake = fakeHttp(request => {
		const special = override?.(request);
		if (special !== undefined) return special;
		const { action, endblock, offset, page, startblock } = request.query;
		if (action === "eth_blockNumber") return { id: 1, jsonrpc: "2.0", result: "0x186a0" };
		if (action === "eth_call") return { id: 1, jsonrpc: "2.0", result: word(18) };
		const rows = (chain[action as keyof Chain] ?? []).filter(
			row => +row.blockNumber! >= +startblock! && +row.blockNumber! <= +endblock!,
		);
		const result = rows.slice((+page! - 1) * +offset!, +page! * +offset!);
		return result.length
			? { message: "OK", result, status: "1" }
			: { message: "No transactions found", result: [], status: "0" };
	}, httpOptions);
	return { ...fake, explorer: new EvmExplorer(fake.http, env) };
}
const first = async (chain: Chain) => (await collect(explorer(chain).explorer, ethereum, me)).activities[0];

test("a swap merges the three listings into one transaction, with the fee apart", async () => {
	const activity = await first({
		tokentx: [token(10, "0xa", { from: router, to: me, value: "2500000" })],
		txlist: [tx(10, "0xa", { to: router, value: "1000000000000000001" })],
		txlistinternal: [internal(10, "0xa", { from: router, to: me, value: "1" })],
	});
	expect(summary(activity)).toEqual([`OUT 1 ETH ${router}`, `IN 2.5 USDC ${router}`]);
	expect(activity).toMatchObject({ at: "2023-11-14T22:13:30.000Z", failed: false, fee: "0.000021" });
});

test("a failed transaction pays the fee and moves nothing", async () => {
	const activity = await first({ txlist: [tx(1, "0xa", { isError: "1", value: "5" })] });
	expect(activity).toMatchObject({ failed: true, fee: "0.000021", movements: [] });
});

test("poisoning, NFTs, reverted calls and failures of others leave no trace", async () => {
	const { explorer: evm } = explorer({
		tokentx: [
			token(1, "0xa", { value: "0" }),
			token(2, "0xb", { from: bob, to: me, tokenID: "7", value: "1" }),
		],
		txlist: [
			tx(3, "0xc", { from: bob, isError: "1", to: me, value: "9" }),
			tx(4, "0xd", { from: bob, to: me }),
		],
		txlistinternal: [
			internal(5, "0xe", { from: bob, isError: "1", to: me, value: "9" }),
			internal(6, "0xf", { from: bob, to: me, type: "delegatecall", value: "9" }),
		],
	});
	expect((await collect(evm, ethereum, me)).activities).toEqual([]);
});

test("a transfer to itself and an approval are fee-only; a receipt has no fee", async () => {
	const { explorer: evm } = explorer({
		tokentx: [token(3, "0xc", { from: bob, to: me, value: "1" })],
		txlist: [tx(1, "0xa", { to: me, value: "5" }), tx(2, "0xb", { to: usdc })],
	});
	const { activities } = await collect(evm, ethereum, me);
	expect(activities.map(item => [item.fee, item.movements.length])).toEqual([
		["0.000021", 0],
		["0.000021", 0],
		[null, 1],
	]);
	expect(summary(activities[2])).toEqual([`IN 0.000001 USDC ${bob}`]);
});

test("the L1 fee of a rollup is added when the source exposes it", async () => {
	expect((await first({ txlist: [tx(1, "0xa", { L1FeesPaid: "79000000000000" })] }))?.fee).toBe("0.0001");
});

test("decimals missing from the listing come from the contract", async () => {
	const activity = await first({
		tokentx: [
			token(1, "0xa", {
				from: bob,
				to: me,
				tokenDecimal: "0",
				tokenName: "",
				tokenSymbol: "",
				value: "1500000000000000000",
			}),
		],
	});
	expect(activity?.movements[0]).toMatchObject({
		amount: "1.5",
		token: { decimals: 18, symbol: "0x0000…00dd" },
	});
});

test("a contract that reverts the decimals call does not block the history, but an outage does", async () => {
	const bare = { from: bob, to: me, tokenDecimal: "0", tokenSymbol: "", value: "5" };
	const chain = { tokentx: [token(1, "0xa", bare), token(2, "0xb", bare)] };
	const answering = (body: object) =>
		explorer(chain, {}, ({ query }) =>
			query.action === "eth_call" ? Response.json(body, { status: 500 }) : undefined,
		);
	const reverting = answering({ error: { code: 3, message: "RPC Request failed." }, id: 1 });
	const { activities } = await collect(reverting.explorer, ethereum, me);
	expect(activities.map(item => item.movements[0]?.amount)).toEqual(["5", "5"]);
	expect(reverting.requests.filter(({ query }) => query.action === "eth_call")).toHaveLength(4);
	await expect(collect(answering({ message: "oops" }).explorer, ethereum, me)).rejects.toMatchObject({
		retryable: true,
	});
});

test("transactions stay whole across truncated pages and any cursor resumes without gaps", async () => {
	const blocks = Array.from({ length: 2600 }, (_, index) => 10 + Math.floor(index / 3));
	const chain = {
		// Same blocks in both listings, but the token pages truncate elsewhere.
		tokentx: blocks.flatMap((block, i) => [
			token(block, `0x${i}`, { to: router, value: "1" }),
			token(block, `0x${i}`, { from: router, to: me, value: "3" }),
		]),
		txlist: blocks.map((block, i) => tx(block, `0x${i}`, { transactionIndex: String(i % 3) })),
	};
	const { explorer: evm } = explorer(chain);
	const all = await collect(evm, ethereum, me);
	expect(all.pages.length).toBeGreaterThan(3);
	expect(all.activities.map(item => item.hash)).toEqual(blocks.map((_, i) => `0x${i}`));
	for (const item of all.activities) {
		expect(item.fee).not.toBeNull();
		expect(item.movements).toHaveLength(1);
	}
	let read = 0;
	for (const page of all.pages) {
		read += page.activities.length;
		const rest = await collect(evm, ethereum, me, page.cursor);
		expect(rest.activities).toHaveLength(blocks.length - read);
	}
	expect(all.cursor).toBe(String(100_000 - 64 + 1));
});

test("blocks without enough confirmations wait for the next sync", async () => {
	const chain = { txlist: [tx(99_936, "0xa"), tx(99_937, "0xb")] };
	const { activities } = await collect(explorer(chain).explorer, ethereum, me);
	expect(activities.map(item => item.hash)).toEqual(["0xa"]);
});

test("a response that is too large is read in smaller pages", async () => {
	const chain = { txlist: Array.from({ length: 700 }, (_, i) => tx(i, `0x${i}`)) };
	const { explorer: evm } = explorer(chain, {}, ({ query }) =>
		query.action === "txlist" && +query.offset! > 250
			? { padding: "x".repeat(33 * 1024 * 1024) }
			: undefined,
	);
	expect((await collect(evm, ethereum, me)).activities).toHaveLength(700);
});

test("a page the source cannot serve is retried smaller", async () => {
	const chain = { txlist: Array.from({ length: 700 }, (_, i) => tx(i, `0x${i}`)) };
	const { explorer: evm } = explorer(chain, {}, ({ query }) =>
		query.action === "txlist" && +query.offset! > 250
			? new Response("<html>", { status: 504 })
			: undefined,
	);
	expect((await collect(evm, ethereum, me)).activities).toHaveLength(700);
});

test("without a key only the chains of Routescan are supported", () => {
	expect(explorer({}).explorer.supports(ethereum)).toBe(true);
	expect(explorer({}).explorer.supports(henesys)).toBe(true);
	expect(explorer({}).explorer.supports(base)).toBe(false);
	expect(explorer({}, { ETHERSCAN_API_KEY: "k" }).explorer.supports(base)).toBe(false);
	expect(explorer({}, { ETHERSCAN_API_KEY: "k", ETHERSCAN_PLAN: "lite" }).explorer.supports(base)).toBe(
		true,
	);
	expect(explorer({}, { ETHERSCAN_API_KEY: "k" }).explorer.supports(henesys)).toBe(true);
	expect(explorer({}).explorer.supports({ ...ethereum, chainId: null })).toBe(false);
});

test("a chain outside both Etherscan and Routescan is unsupported whatever the plan", () => {
	const unknown = { ...ethereum, chainId: "999999" };
	for (const plan of ["free", "lite", "standard", "advanced", "professional"])
		expect(
			explorer({}, { ETHERSCAN_API_KEY: "k", ETHERSCAN_PLAN: plan }).explorer.supports(unknown),
		).toBe(false);
});

test("the free plan covers Polygon, Linea and Monad, not the chains sold on paid plans", () => {
	const env = { ETHERSCAN_API_KEY: "k" };
	const network = (chainId: string) => ({ ...ethereum, chainId });
	for (const chainId of ["137", "59144", "143"])
		expect(explorer({}, env).explorer.supports(network(chainId))).toBe(true);
	for (const chainId of ["10", "56", "97", "100", "999", "4663", "5042", "8453", "84532", "11155420"])
		expect(explorer({}, env).explorer.supports(network(chainId))).toBe(false);
	expect(explorer({}, { ...env, ETHERSCAN_PLAN: "LITE" }).explorer.supports(network("8453"))).toBe(true);
	expect(explorer({}, env).explorer.supports(network("43114"))).toBe(true);
});

test("the configured plan sets the Etherscan request spacing", async () => {
	const spaced = async (plan?: string) => {
		const slept: number[] = [];
		let time = 0;
		const fake = explorer(
			{},
			{ ETHERSCAN_API_KEY: "k", ...(plan ? { ETHERSCAN_PLAN: plan } : {}) },
			undefined,
			{
				now: () => time,
				sleep: async ms => {
					slept.push(ms);
					time += ms;
				},
			},
		);
		await collect(fake.explorer, ethereum, me);
		return slept;
	};
	for (const [plan, spacing] of [
		["free", 334],
		["lite", 200],
		["standard", 100],
		["advanced", 50],
		["professional", 34],
	] as const) {
		const slept = await spaced(plan);
		expect(slept.length).toBeGreaterThan(1);
		expect(new Set(slept)).toEqual(new Set([spacing]));
	}
	expect(new Set(await spaced())).toEqual(new Set([334]));
	expect(new Set(await spaced("enterprise"))).toEqual(new Set([334]));
});

test("Monad native movements use MON", async () => {
	const monad = { chainId: "143", coingeckoId: "monad", id: "crypto-network-monad" };
	const { activities } = await collect(
		explorer({ txlist: [tx(1, "0xa", { value: "1000000000000000000" })] }, { ETHERSCAN_API_KEY: "k" })
			.explorer,
		monad,
		me,
	);
	expect(summary(activities[0])).toEqual([`OUT 1 MON ${bob}`]);
});

test("the key goes to Etherscan only, and Avalanche and Henesys stay on Routescan", async () => {
	const fake = explorer({}, { ETHERSCAN_API_KEY: "SECRET", ETHERSCAN_PLAN: "lite" });
	await collect(fake.explorer, base, me);
	expect(
		fake.requests.every(({ query, url }) => url.host === "api.etherscan.io" && query.chainid === "8453"),
	).toBe(true);
	for (const chainId of ["43114", "68414"]) {
		fake.requests.length = 0;
		await collect(fake.explorer, { ...base, chainId }, me);
		expect(
			fake.requests.every(
				({ url }) =>
					url.host === "api.routescan.io" &&
					url.pathname.includes(`/${chainId}/`) &&
					!url.href.includes("SECRET"),
			),
		).toBe(true);
	}
});

test("Henesys native movements use NXPC", async () => {
	const { activities } = await collect(
		explorer({ txlist: [tx(1, "0xa", { value: "1000000000000000000" })] }).explorer,
		henesys,
		me,
	);
	expect(summary(activities[0])).toEqual([`OUT 1 NXPC ${bob}`]);
});

test("Routescan serves the chains Etherscan does not cover, with or without a key", async () => {
	const hemi = { chainId: "43111", coingeckoId: "hemi", id: "crypto-network-hemi" };
	const envs: Record<string, string>[] = [{}, { ETHERSCAN_API_KEY: "SECRET" }];
	for (const env of envs) {
		const fake = explorer({}, env);
		expect(fake.explorer.supports(hemi)).toBe(true);
		await collect(fake.explorer, hemi, me);
		expect(
			fake.requests.every(({ url }) => url.host === "api.routescan.io" && !url.href.includes("SECRET")),
		).toBe(true);
	}
});

test("Etherscan wins where the plan covers the chain and Routescan fills the rest", async () => {
	const mantle = { chainId: "5000", coingeckoId: "mantle", id: "crypto-network-mantle" };
	const keyed = explorer({}, { ETHERSCAN_API_KEY: "SECRET" });
	await collect(keyed.explorer, mantle, me);
	expect(keyed.requests.every(({ url }) => url.host === "api.etherscan.io")).toBe(true);
	const keyless = explorer({});
	await collect(keyless.explorer, mantle, me);
	expect(keyless.requests.every(({ url }) => url.host === "api.routescan.io")).toBe(true);
});

test("failures reported with status 200 are told apart", async () => {
	const attempt = async (result: string) => {
		const fake = explorer({}, { ETHERSCAN_API_KEY: "SECRET", ETHERSCAN_PLAN: "lite" }, ({ query }) =>
			query.action === "txlist" ? { message: "NOTOK", result, status: "0" } : undefined,
		);
		const error = await collect(fake.explorer, base, me).then(
			() => null,
			(reason: ExplorerError) => reason,
		);
		return [
			error?.retryable,
			error?.message,
			fake.requests.filter(({ query }) => query.action === "txlist").length,
		];
	};
	expect(await attempt("Max calls per sec rate limit reached (3/sec)")).toEqual([
		true,
		expect.stringContaining("indisponível"),
		4,
	]);
	expect(
		await attempt(
			"Free API access is not supported for this chain. Please upgrade your api plan for full chain coverage.",
		),
	).toEqual([false, expect.stringContaining("plano pago"), 1]);
	expect(await attempt("Max daily rate limit reached. 100000 (100%) used")).toEqual([
		true,
		expect.stringContaining("Limite"),
		1,
	]);
	expect(await attempt("Invalid API Key SECRET")).toEqual([
		false,
		expect.not.stringContaining("SECRET"),
		1,
	]);
});

test("balances use the decimals of each contract and omit what declares none", async () => {
	const { explorer: evm } = explorer({}, {}, ({ query }) => {
		if (query.action === "balance") return { message: "OK", result: "5993277369643463469", status: "1" };
		if (query.action === "tokenbalance") return { message: "OK", result: "55400364", status: "1" };
		if (query.action === "eth_call") return { result: query.to === usdc ? word(6) : "0x" };
	});
	expect(await evm.balances(ethereum, me, [usdc, bob])).toEqual([
		{ amount: "5.993277369643463469", contract: null },
		{ amount: "55.400364", contract: usdc },
	]);
});
