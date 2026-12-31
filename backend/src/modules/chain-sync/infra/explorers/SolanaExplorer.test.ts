import { expect, test } from "bun:test";
import { collect, fakeHttp, summary } from "./fixtures";
import { solanaActivity, SolanaExplorer } from "./SolanaExplorer";

const network = { chainId: null, coingeckoId: "solana", id: "crypto-network-solana" };
type Lamports = Record<string, [pre: number, post: number]>;
type Tokens = [
	account: string,
	owner: string | null,
	mint: string,
	pre: string | null,
	post: string | null,
][];
/** Solana lists the fee payer first; `payer` names it because the linter sorts the keys of `lamports`. */
function tx(
	lamports: Lamports,
	tokens: Tokens = [],
	{ err = null as unknown, fee = 5000, payer = Object.keys(lamports)[0]! } = {},
) {
	const keys = [...new Set([payer, ...Object.keys(lamports), ...tokens.map(([account]) => account)])];
	const side = (index: 3 | 4) =>
		tokens
			.filter(token => token[index] !== null)
			.map(token => ({
				accountIndex: keys.indexOf(token[0]),
				mint: token[2],
				...(token[1] ? { owner: token[1] } : {}),
				uiTokenAmount: { amount: token[index], decimals: 6 },
			}));
	return {
		blockTime: 1_700_000_000,
		meta: {
			err,
			fee,
			// The last key arrives through a lookup table.
			loadedAddresses: { readonly: [], writable: keys.slice(-1) },
			postBalances: keys.map(key => lamports[key]?.[1] ?? 0),
			postTokenBalances: side(4),
			preBalances: keys.map(key => lamports[key]?.[0] ?? 0),
			preTokenBalances: side(3),
		},
		transaction: { message: { accountKeys: keys.slice(0, -1) } },
	};
}
const read = (transaction: object, accounts: string[] = []) =>
	solanaActivity(transaction as Record<string, unknown>, "me", new Set(accounts), "sig");

test("a transfer excludes the fee, which only the payer has", () => {
	const transaction = tx({ bob: [0, 1_000_000_000], me: [1_000_005_000, 0] }, [], { payer: "me" });
	expect(read(transaction)).toMatchObject({ failed: false, fee: "0.000005" });
	expect(summary(read(transaction)!)).toEqual(["OUT 1 SOL bob"]);
	const received = read(tx({ bob: [10_005_000, 0], me: [0, 10_000_000] }));
	expect([received?.fee, summary(received!)]).toEqual([null, ["IN 0.01 SOL bob"]]);
});

test("a token received only by the token account is attributed to the owner", () => {
	const activity = read(
		tx({ bob: [5000, 0] }, [
			["bobAta", "bob", "Mint", "2500000", "0"],
			["myAta", "me", "Mint", null, "2500000"],
		]),
	);
	expect(activity?.fee).toBeNull();
	expect(summary(activity!)).toEqual(["IN 2.5 Mint bob"]);
	expect(activity?.movements[0]?.token).toMatchObject({ contract: "Mint", decimals: 6 });
});

test("a swap nets each mint across the token accounts of the owner", () => {
	const activity = read(
		tx({ me: [2_000_005_000, 1_000_000_000], pool: [0, 1_000_000_000] }, [
			["ata1", "me", "Mint", "5000000", "0"],
			["ata2", "me", "Mint", "0", "8000000"],
			["vault", "pool", "Mint", "9000000", "6000000"],
		]),
	);
	expect(summary(activity!)).toEqual(["OUT 1 SOL pool", "IN 3 Mint pool"]);
});

test("a failure costs the payer the fee, and nothing to anyone else", () => {
	const failed = { err: { InstructionError: [0, "Custom"] } };
	expect(read(tx({ bob: [1, 1], me: [5000, 0] }, [], { ...failed, payer: "me" }))).toMatchObject({
		failed: true,
		fee: "0.000005",
		movements: [],
	});
	expect(read(tx({ bob: [5000, 0], me: [1, 1] }, [], failed))).toBeNull();
});

test("a transfer to itself is fee-only, and old transactions without owners use the known accounts", () => {
	expect(read(tx({ me: [10_000, 5000], x: [0, 0] }))).toMatchObject({ fee: "0.000005", movements: [] });
	const old = tx({ bob: [5000, 0] }, [["myAta", null, "Mint", "0", "1"]]);
	expect(read(old)).toBeNull();
	expect(summary(read(old, ["myAta"])!)).toEqual(["IN 0.000001 Mint -"]);
});

interface Listed {
	signature: string;
	slot: number;
	accounts: string[];
	transaction: object;
	failed?: boolean;
}
function explorer(ledger: Listed[], open: string[], slot = 10_150) {
	const fake = fakeHttp(({ body }) => {
		const [target, options] = body.params;
		const respond = (result: unknown) => ({ id: 1, jsonrpc: "2.0", result });
		if (body.method === "getSlot") return respond(slot);
		if (body.method === "getBalance") return new Response('{"result":{"value":18446744073709551615}}');
		if (body.method === "getTransaction")
			return respond(ledger.find(item => item.signature === target)?.transaction ?? null);
		if (body.method === "getTokenAccountsByOwner")
			return respond({
				value: options.programId.startsWith("Tokenkeg")
					? open.map(pubkey => ({
							account: {
								data: {
									parsed: {
										info: {
											mint: "Mint",
											tokenAmount: { amount: "1500000", decimals: 6 },
										},
									},
								},
							},
							pubkey,
						}))
					: [],
			});
		const list = ledger.filter(item => item.accounts.includes(target)).toReversed();
		const start = options.before ? list.findIndex(item => item.signature === options.before) + 1 : 0;
		return respond(
			list.slice(start, start + options.limit).map((item, index) => ({
				err: item.failed ? {} : null,
				signature: item.signature,
				slot: item.slot,
				transactionIndex: list.length - start - index,
			})),
		);
	});
	return { ...fake, explorer: new SolanaExplorer(fake.http, {}) };
}
const gift = (account: string) => tx({ bob: [5000, 0] }, [[account, "me", "Mint", "0", "1"]]);

test("transfers to token accounts are found, including accounts already closed", async () => {
	const { explorer: solana } = explorer(
		[
			{ accounts: ["me", "closed"], signature: "s1", slot: 1, transaction: gift("closed") },
			{ accounts: ["closed"], signature: "s2", slot: 1, transaction: gift("closed") },
			{ accounts: ["open"], signature: "s3", slot: 2, transaction: gift("open") },
			{ accounts: ["closed"], signature: "s4", slot: 9000, transaction: gift("closed") },
			{ accounts: ["open"], failed: true, signature: "s5", slot: 9001, transaction: {} },
			{ accounts: ["me"], signature: "recent", slot: 10_001, transaction: gift("open") },
		],
		["open"],
	);
	const { activities, cursor } = await collect(solana, network, "me");
	expect(activities.map(item => item.hash)).toEqual(["s1", "s2", "s3", "s4"]);
	expect(cursor).toBe("10001");
});

test("pages ascend, end at slot borders and resume without gaps", async () => {
	const ledger = Array.from({ length: 1205 }, (_, i) => ({
		accounts: ["me"],
		signature: `s${i}`,
		slot: 10 + Math.floor(i / 4),
		transaction: gift("open"),
	}));
	const { explorer: solana } = explorer(ledger, ["open"]);
	const all = await collect(solana, network, "me");
	expect(all.activities.map(item => item.hash)).toEqual(ledger.map(item => item.signature));
	let seen = 0;
	for (const page of all.pages.slice(0, 5)) {
		seen += page.activities.length;
		expect((await collect(solana, network, "me", page.cursor)).activities).toHaveLength(1205 - seen);
	}
});

test("a listed transaction the node does not return stops the sync", async () => {
	const { explorer: solana } = explorer(
		[{ accounts: ["me"], signature: "s1", slot: 1, transaction: null as unknown as object }],
		[],
	);
	await expect(collect(solana, network, "me")).rejects.toMatchObject({ retryable: true });
});

test("balances keep every digit and add up the accounts of a mint", async () => {
	expect(await explorer([], ["a", "b"]).explorer.balances(network, "me", ["Mint", "Other"])).toEqual([
		{ amount: "18446744073.709551615", contract: null },
		{ amount: "3", contract: "Mint" },
		{ amount: "0", contract: "Other" },
	]);
});
