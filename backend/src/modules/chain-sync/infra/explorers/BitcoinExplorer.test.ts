import { expect, test } from "bun:test";
import { bitcoinActivity, BitcoinExplorer } from "./BitcoinExplorer";
import { collect, fakeHttp, summary } from "./fixtures";

const network = { chainId: null, coingeckoId: "ordinals", id: "crypto-network-bitcoin" };
type Party = [address: string | null, value: number];
const output = ([address, value]: Party) => ({
	...(address ? { scriptpubkey_address: address } : {}),
	value,
});
const tx = (txid: string, height: number, inputs: Party[], outputs: Party[]) => ({
	fee:
		inputs.reduce((sum, [, value]) => sum + value, 0) -
		outputs.reduce((sum, [, value]) => sum + value, 0),
	status: { block_height: height, block_time: 1_700_000_000 + height, confirmed: true },
	txid,
	vin: inputs.map(input => ({ prevout: output(input) })),
	vout: outputs.map(output),
});
const read = (inputs: Party[], outputs: Party[]) => bitcoinActivity(tx("a", 1, inputs, outputs), "me", 1);

test("a payment is the amount sent, without the change and the fee", () => {
	const activity = read(
		[["me", 100_000]],
		[
			["bob", 30_000],
			["me", 69_000],
		],
	);
	expect(summary(activity!)).toEqual(["OUT 0.0003 BTC bob"]);
	expect(activity?.fee).toBe("0.00001");
});

test("a receipt has no fee, and a counterparty only when it is a single one", () => {
	const one = read(
		[
			["bob", 60_000],
			["bob", 50_000],
		],
		[["me", 100_000]],
	);
	expect(summary(one!)).toEqual(["IN 0.001 BTC bob"]);
	expect(one?.fee).toBeNull();
	expect(
		summary(
			read(
				[
					["bob", 60_000],
					["eve", 50_000],
				],
				[["me", 100_000]],
			)!,
		),
	).toEqual(["IN 0.001 BTC -"]);
	expect(
		summary(
			read(
				[
					["bob", 60_000],
					[null, 50_000],
				],
				[["me", 100_000]],
			)!,
		),
	).toEqual(["IN 0.001 BTC -"]);
});

test("a consolidation is fee-only", () => {
	expect(
		read(
			[
				["me", 50_000],
				["me", 50_000],
			],
			[
				["me", 99_000],
				[null, 0],
			],
		),
	).toMatchObject({
		fee: "0.00001",
		movements: [],
	});
});

test("shared inputs split the fee, and movement minus fee is the change of balance", () => {
	const inputs: Party[] = [
		["me", 75_000],
		["other", 25_000],
	];
	const outputs: Party[] = [["bob", 96_000]];
	const mine = bitcoinActivity(tx("a", 1, inputs, outputs), "me", 1);
	const theirs = bitcoinActivity(tx("a", 1, inputs, outputs), "other", 1);
	expect([mine?.fee, summary(mine!)]).toEqual(["0.00003", ["OUT 0.00072 BTC bob"]]);
	expect([theirs?.fee, summary(theirs!)]).toEqual(["0.00001", ["OUT 0.00024 BTC bob"]]);
});

test("a coinbase output is a receipt", () => {
	const transaction = {
		...tx("a", 1, [], [["me", 5_000_000_000]]),
		vin: [{ is_coinbase: true, prevout: null }],
	};
	expect(summary(bitcoinActivity(transaction, "me", 1)!)).toEqual(["IN 50 BTC -"]);
});

/** Newest first, 25 per request, as the API lists. */
function chain(heights: number[], tip = 1005) {
	const list = heights.map((height, i) => tx(`t${i}`, height, [["bob", 2000]], [["me", 1000]])).reverse();
	const fake = fakeHttp(({ url }) => {
		if (url.pathname.endsWith("/tip/height")) return tip;
		const [, after] = url.pathname.split("/txs/chain");
		if (after === undefined)
			return { chain_stats: { funded_txo_sum: 9000, spent_txo_sum: 1000, tx_count: list.length } };
		const start = after ? list.findIndex(item => `/${item.txid}` === after) + 1 : 0;
		return start || !after ? list.slice(start, start + 25) : [];
	});
	return { ...fake, explorer: new BitcoinExplorer(fake.http), list };
}
const heights = Array.from({ length: 260 }, (_, i) => 100 + Math.floor(i / 7));

test("the history is emitted oldest first, in pages that end at block borders", async () => {
	const { explorer } = chain(heights);
	const all = await collect(explorer, network, "me");
	expect(all.activities.map(item => item.hash)).toEqual(heights.map((_, i) => `t${i}`));
	expect(all.pages.length).toBeGreaterThan(1);
	expect(all.cursor).toBe("1001");
	let seen = 0;
	for (const page of all.pages) {
		seen += page.activities.length;
		expect((await collect(explorer, network, "me", page.cursor)).activities).toHaveLength(260 - seen);
	}
});

test("a resumed walk stops at the cursor", async () => {
	const { explorer, requests } = chain(heights);
	const { activities } = await collect(explorer, network, "me", "136");
	expect(activities).toHaveLength(8);
	expect(requests.filter(({ url }) => url.pathname.includes("/txs/"))).toHaveLength(1);
});

test("recent blocks wait, and a tip behind the cursor changes nothing", async () => {
	const { explorer } = chain([1000, 1001]);
	expect((await collect(explorer, network, "me")).activities.map(item => item.hash)).toEqual(["t0"]);
	expect((await collect(explorer, network, "me", "1002")).pages).toEqual([]);
});

test("a listing that ends early is an error, never a shorter history", async () => {
	const { explorer, list } = chain(heights);
	const fake = fakeHttp(({ url }) => {
		if (url.pathname.endsWith("/tip/height")) return 1005;
		if (url.pathname.endsWith("/chain")) return list.slice(0, 25);
		return url.pathname.includes("/txs/") ? [] : { chain_stats: { tx_count: list.length } };
	});
	await expect(collect(new BitcoinExplorer(fake.http), network, "me")).rejects.toThrow("inválida");
	expect(await explorer.balances(network, "me")).toEqual([{ amount: "0.00008", contract: null }]);
});
