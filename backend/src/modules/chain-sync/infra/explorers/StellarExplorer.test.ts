import { expect, test } from "bun:test";
import { collect, fakeHttp, summary } from "./fixtures";
import { StellarExplorer } from "./StellarExplorer";

const network = { chainId: null, coingeckoId: "stellar", id: "crypto-network-stellar" };
const usdc = { asset_code: "USDC", asset_issuer: "ISSUER", asset_type: "credit_alphanum4" };
const native = { asset_type: "native" };
const toid = (ledger: number, transaction: number, operation = 0) =>
	(BigInt(ledger) << 32n) | (BigInt(transaction) << 12n) | BigInt(operation);
const created_at = "2026-01-02T03:04:05Z";
const tx = (ledger: number, order: number, extra = {}) => ({
	created_at,
	fee_account: "me",
	fee_charged: "100",
	hash: `h${ledger}-${order}`,
	paging_token: String(toid(ledger, order)),
	successful: true,
	...extra,
});
const effect = (ledger: number, order: number, index: number, type: string, data: object) => ({
	account: "me",
	created_at,
	paging_token: `${toid(ledger, order, 1)}-${index}`,
	type,
	...data,
});
const payment = (ledger: number, order: number, type: string, data: object) => ({
	paging_token: String(toid(ledger, order, 1)),
	type,
	...data,
});
type Listing = { paging_token: string }[];
function explorer(chain: {
	transactions?: Listing;
	effects?: Listing;
	payments?: Listing;
	account?: object;
}) {
	const order = (token: string) => {
		const [operation, index = "0"] = token.split("-");
		return BigInt(operation!) * 100_000n + BigInt(index);
	};
	const fake = fakeHttp(({ query, url }) => {
		if (url.pathname === "/") return { history_elder_ledger: 10, history_latest_ledger: 1012 };
		if (url.pathname.startsWith("/operations/"))
			return { created_at, transaction_hash: "from-operation" };
		const kind = url.pathname.split("/")[3] as "effects" | undefined;
		if (!kind) return chain.account ?? new Response("{}", { status: 404 });
		const records = (chain[kind] ?? [])
			.filter(row => order(row.paging_token) > order(query.cursor!))
			.slice(0, Number(query.limit));
		return { _embedded: { records } };
	});
	return { ...fake, explorer: new StellarExplorer(fake.http) };
}
const only = async (chain: Parameters<typeof explorer>[0]) =>
	(await collect(explorer(chain).explorer, network, "me")).activities[0];

test("a payment names the other side and the fee stays apart", async () => {
	const activity = await only({
		effects: [effect(20, 1, 1, "account_debited", { ...native, amount: "7692.3786328" })],
		payments: [payment(20, 1, "payment", { from: "me", to: "bob" })],
		transactions: [tx(20, 1)],
	});
	expect(summary(activity)).toEqual(["OUT 7692.3786328 XLM bob"]);
	expect(activity).toMatchObject({ at: "2026-01-02T03:04:05.000Z", fee: "0.00001", hash: "h20-1" });
});

test("a path payment to itself is a swap, without counting its trades twice", async () => {
	const activity = await only({
		effects: [
			effect(20, 1, 1, "account_credited", { ...usdc, amount: "1.5" }),
			effect(20, 1, 2, "account_debited", { ...native, amount: "10.0" }),
			effect(20, 1, 3, "trade", {
				bought_amount: "1.5",
				bought_asset_code: "USDC",
				bought_asset_issuer: "ISSUER",
				bought_asset_type: "credit_alphanum4",
				seller: "maker",
				sold_amount: "10.0",
				sold_asset_type: "native",
			}),
		],
		payments: [payment(20, 1, "path_payment_strict_send", { from: "me", to: "me" })],
		transactions: [tx(20, 1)],
	});
	expect(summary(activity)).toEqual(["IN 1.5 USDC -", "OUT 10 XLM -"]);
	expect(activity?.movements[0]?.token.contract).toBe("USDC:ISSUER");
});

test("an offer filled by someone else is a trade without a fee", async () => {
	const activity = await only({
		effects: [
			effect(20, 1, 4, "trade", {
				bought_amount: "2.0",
				bought_asset_type: "native",
				seller: "taker",
				sold_amount: "1.0",
				sold_asset_code: "USDC",
				sold_asset_issuer: "ISSUER",
				sold_asset_type: "credit_alphanum4",
			}),
		],
		transactions: [tx(20, 1, { fee_account: "taker" })],
	});
	expect(summary(activity)).toEqual(["OUT 1 USDC taker", "IN 2 XLM taker"]);
	expect(activity?.fee).toBeNull();
});

test("creation, merge and liquidity pools move balances", async () => {
	const { explorer: stellar } = explorer({
		effects: [
			effect(20, 1, 1, "account_created", { starting_balance: "5.0" }),
			effect(21, 1, 1, "liquidity_pool_deposited", {
				reserves_deposited: [
					{ amount: "1.0", asset: "native" },
					{ amount: "2.0", asset: "USDC:ISSUER" },
				],
			}),
			effect(22, 1, 1, "account_debited", { ...native, amount: "4.0" }),
		],
		payments: [
			payment(20, 1, "create_account", { account: "me", funder: "bob" }),
			payment(22, 1, "account_merge", { account: "me", into: "bob" }),
		],
		transactions: [tx(20, 1, { fee_account: "bob" }), tx(21, 1), tx(22, 1)],
	});
	const { activities } = await collect(stellar, network, "me");
	expect(activities.map(summary)).toEqual([
		["IN 5 XLM bob"],
		["OUT 1 XLM -", "OUT 2 USDC -"],
		["OUT 4 XLM bob"],
	]);
});

test("failures cost the fee, and transactions paid by others without effects are left out", async () => {
	const { explorer: stellar } = explorer({
		transactions: [tx(20, 1, { successful: false }), tx(20, 2, { fee_account: "bob" })],
	});
	const { activities } = await collect(stellar, network, "me");
	expect(activities).toHaveLength(1);
	expect(activities[0]).toMatchObject({ failed: true, fee: "0.00001", movements: [] });
});

test("an effect whose transaction is not listed takes the hash from its operation", async () => {
	const activity = await only({
		effects: [effect(20, 1, 1, "account_credited", { ...native, amount: "1" })],
	});
	expect(activity?.hash).toBe("from-operation");
});

test("ledgers stay whole across pages, resume anywhere and start at the oldest one available", async () => {
	const ledgers = Array.from({ length: 450 }, (_, i) => 20 + Math.floor(i / 3));
	const { explorer: stellar, requests } = explorer({
		effects: ledgers.flatMap((ledger, i) => [
			effect(ledger, (i % 3) + 1, 1, "account_debited", { ...native, amount: "1.0" }),
			effect(ledger, (i % 3) + 1, 2, "account_credited", { ...usdc, amount: "1.0" }),
		]),
		transactions: ledgers.map((ledger, i) => tx(ledger, (i % 3) + 1)),
	});
	const all = await collect(stellar, network, "me");
	expect(all.activities.map(item => item.hash)).toEqual(
		ledgers.map((ledger, i) => `h${ledger}-${(i % 3) + 1}`),
	);
	expect(all.activities.every(item => item.movements.length === 2)).toBe(true);
	expect(all.cursor).toBe("1001");
	expect(requests.find(({ query }) => query.cursor)?.query.cursor).toBe(String((10n << 32n) - 1n));
	let seen = 0;
	for (const page of all.pages) {
		seen += page.activities.length;
		expect((await collect(stellar, network, "me", page.cursor)).activities).toHaveLength(450 - seen);
	}
});

test("balances cover issued assets, and an account that does not exist holds nothing", async () => {
	const account = {
		balances: [
			{ ...usdc, balance: "4.9735619" },
			{ asset_type: "liquidity_pool_shares", balance: "3.0" },
			{ ...native, balance: "922337203685.4775807" },
		],
	};
	expect(await explorer({ account }).explorer.balances(network, "me", ["USDC:ISSUER"])).toEqual([
		{ amount: "922337203685.4775807", contract: null },
		{ amount: "4.9735619", contract: "USDC:ISSUER" },
	]);
	expect(await explorer({}).explorer.balances(network, "me", [])).toEqual([
		{ amount: "0", contract: null },
	]);
});
