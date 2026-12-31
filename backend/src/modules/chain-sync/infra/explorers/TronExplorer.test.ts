import { expect, test } from "bun:test";
import { collect, fakeHttp, type FakeRequest, summary } from "./fixtures";
import { TronExplorer } from "./TronExplorer";

const network = { chainId: null, coingeckoId: "tron", id: "crypto-network-tron" };
const me = "TMuA6YqfCeX8EhbfYEg5y7S4DqzSJireY9";
const meHex = "4182dd6b9966724ae2fdc79b416c7588da67ff1b35";
const usdt = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const usdtHex = "41a614f803b6fd780986a42c78ec9c7f77e6ded13c";
const bob = "TRWkuqvtjc6FXsbJhpnJNG7bB6CAwu6dfM";
const now = 1_700_000_000_000;

const tx = (
	time: number,
	txID: string,
	type: string,
	value: object,
	ret: object = {},
	extra: object = {},
) => ({
	block_timestamp: time,
	raw_data: { contract: [{ parameter: { value: { owner_address: meHex, ...value } }, type }] },
	ret: [{ contractRet: "SUCCESS", fee: 1_100_000, ...ret }],
	txID,
	...extra,
});
const internal = (
	time: number,
	tx_id: string,
	from: string,
	to: string,
	value: number,
	rejected = false,
) => ({
	block_timestamp: time,
	data: { call_value: { _: value }, note: "call", rejected },
	from_address: from,
	to_address: to,
	tx_id,
});
const trc20 = (
	time: number,
	transaction_id: string,
	from: string,
	to: string,
	value: string,
	extra = {},
) => ({
	block_timestamp: time,
	from,
	to,
	token_info: { address: usdt, decimals: 6, name: "Tether USD", symbol: "USDT" },
	transaction_id,
	type: "Transfer",
	value,
	...extra,
});
type Listing = { block_timestamp: number }[];
function explorer(
	chain: { transactions?: Listing; internal?: Listing; trc20?: Listing },
	override?: (request: FakeRequest) => unknown,
	size = 200,
) {
	const fake = fakeHttp(request => {
		const special = override?.(request);
		if (special !== undefined) return special;
		const { query, url } = request;
		if (url.pathname.endsWith("/getnowblock")) return { block_header: { raw_data: { timestamp: now } } };
		const list = url.pathname.endsWith("/trc20")
			? chain.trc20
			: url.pathname.endsWith("/internal-transactions")
				? chain.internal
				: chain.transactions;
		const range = (list ?? []).filter(
			row =>
				row.block_timestamp >= +query.min_timestamp! && row.block_timestamp <= +query.max_timestamp!,
		);
		const offset = Number(query.fingerprint ?? 0);
		const more = range.length > offset + size;
		return {
			data: range.slice(offset, offset + size),
			meta: more ? { fingerprint: String(offset + size) } : {},
			success: true,
		};
	});
	return { ...fake, explorer: new TronExplorer(fake.http, {}) };
}

test("a swap joins the call, its internal transfers and the tokens", async () => {
	const { explorer: tron } = explorer({
		internal: [
			internal(5, "a", usdtHex, meHex, 2_000_000),
			internal(5, "a", usdtHex, meHex, 9_000_000, true),
		],
		transactions: [
			tx(5, "a", "TriggerSmartContract", { call_value: 500_000, contract_address: usdtHex }),
		],
		trc20: [trc20(5, "a", me, bob, "3000001")],
	});
	const { activities } = await collect(tron, network, me);
	expect(activities).toHaveLength(1);
	expect(activities[0]?.fee).toBe("1.1");
	expect(summary(activities[0])).toEqual([`IN 1.5 TRX ${usdt}`, `OUT 3.000001 USDT ${bob}`]);
});

test("failures, poisoning, approvals and self transfers move nothing", async () => {
	const { explorer: tron } = explorer({
		transactions: [
			tx(
				1,
				"a",
				"TriggerSmartContract",
				{ call_value: 5, contract_address: usdtHex },
				{ contractRet: "REVERT" },
			),
			tx(2, "b", "TransferContract", { amount: 7, to_address: meHex }),
			tx(
				3,
				"c",
				"TransferContract",
				{ amount: 7, owner_address: usdtHex, to_address: meHex },
				{ fee: 1 },
			),
		],
		trc20: [
			trc20(4, "d", me, bob, "0"),
			trc20(5, "e", me, bob, "9", { type: "Approval" }),
			trc20(6, "f", me, me, "9"),
		],
	});
	const { activities } = await collect(tron, network, me);
	expect(activities.map(item => [item.hash, item.failed, item.fee, summary(item)])).toEqual([
		["a", true, "1.1", []],
		["b", false, "1.1", []],
		["c", false, null, [`IN 0.000007 TRX ${usdt}`]],
	]);
});

test("staking rewards enter without a counterparty", async () => {
	const { explorer: tron } = explorer({
		transactions: [tx(1, "a", "WithdrawBalanceContract", {}, { fee: 0 }, { withdraw_amount: 1_250_000 })],
	});
	expect(summary((await collect(tron, network, me)).activities[0])).toEqual(["IN 1.25 TRX -"]);
});

test("pages of the three listings stay aligned and resumable", async () => {
	const times = Array.from({ length: 23 }, (_, i) => 100 + Math.floor(i / 4) * 3);
	const { explorer: tron, requests } = explorer(
		{
			transactions: times.map((time, i) =>
				tx(time, `t${i}`, "TriggerSmartContract", { contract_address: usdtHex }),
			),
			trc20: times.flatMap((time, i) => [
				trc20(time, `t${i}`, me, bob, "1"),
				trc20(time, `t${i}`, usdt, me, "1"),
			]),
		},
		undefined,
		5,
	);
	const all = await collect(tron, network, me);
	expect(all.activities.map(item => item.hash)).toEqual(times.map((_, i) => `t${i}`));
	expect(all.activities.every(item => item.fee && item.movements.length === 2)).toBe(true);
	expect(all.cursor).toBe(String(now - 60_000 + 1));
	let seen = 0;
	for (const page of all.pages) {
		seen += page.activities.length;
		expect((await collect(tron, network, me, page.cursor)).activities).toHaveLength(23 - seen);
	}
	expect(
		requests.every(({ query, url }) => !url.pathname.includes("/v1/") || query.only_confirmed === "true"),
	).toBe(true);
});

test("balances include staked TRX and read each contract", async () => {
	const { explorer: tron, requests } = explorer({}, ({ body, url }) => {
		if (url.pathname.endsWith("/triggerconstantcontract")) {
			const value = body.function_selector === "decimals()" ? 6 : 1_234_567;
			return body.contract_address === usdt
				? { constant_result: [value.toString(16).padStart(64, "0")] }
				: { result: {} };
		}
		if (url.pathname.endsWith(me))
			return {
				data: [
					{
						account_resource: { delegated_frozenV2_balance_for_energy: 4_000_000 },
						balance: 1_000_000,
						frozenV2: [{ amount: 2_000_000 }, { type: "ENERGY" }],
						unfrozenV2: [{ unfreeze_amount: 500_000 }],
					},
				],
				success: true,
			};
	});
	expect(await tron.balances(network, me, [usdt, bob])).toEqual([
		{ amount: "7.5", contract: null },
		{ amount: "1.234567", contract: usdt },
	]);
	const call = requests.find(({ body }) => body?.function_selector === "balanceOf(address)");
	expect(call?.body.parameter).toBe(meHex.slice(2).padStart(64, "0"));
});

test("a suspension notice sets the wait and keyless requests stay a second apart", async () => {
	let refused = true;
	const fake = fakeHttp(
		request => {
			if (refused && request.url.pathname.endsWith("/transactions")) {
				refused = false;
				return new Response(
					'{"Error":"request credit rate exceeded; the query server is suspended for 5 s."}',
					{ status: 429 },
				);
			}
			if (request.url.pathname.endsWith("/getnowblock"))
				return { block_header: { raw_data: { timestamp: now } } };
			return { data: [], meta: {}, success: true };
		},
		{ now: () => 1_000 },
	);
	const tron = new TronExplorer(fake.http, {});
	expect((await collect(tron, network, me)).activities).toEqual([]);
	expect(fake.sleeps[0]).toBe(1000);
	expect(fake.sleeps).toContain(5000);
});

test("a keyed account spends its 500 credits/s at half-second pacing, keeping the costly balance call at a second", async () => {
	const compute = `0x${"0".repeat(63)}6`;
	const fake = fakeHttp(
		request => {
			const pathname = request.url.pathname;
			if (pathname.endsWith("/getnowblock")) return { block_header: { raw_data: { timestamp: now } } };
			if (pathname.endsWith("/triggerconstantcontract")) return { constant_result: [compute.slice(2)] };
			if (pathname === `/v1/accounts/${me}`) return { data: [], success: true };
			return { data: [], meta: {}, success: true };
		},
		{ now: () => 1_000 },
	);
	const tron = new TronExplorer(fake.http, { TRONGRID_API_KEY: "key" });
	await collect(tron, network, me);
	expect(fake.sleeps[0]).toBe(500);
	expect(fake.requests.every(({ headers }) => headers.get("TRON-PRO-API-KEY") === "key")).toBe(true);

	const balances = fakeHttp(
		request =>
			request.url.pathname.endsWith("/triggerconstantcontract")
				? { constant_result: [compute.slice(2)] }
				: { data: [], success: true },
		{ now: () => 1_000 },
	);
	await new TronExplorer(balances.http, { TRONGRID_API_KEY: "key" }).balances(network, me, [usdt]);
	expect(balances.sleeps[0]).toBe(1000);
});
