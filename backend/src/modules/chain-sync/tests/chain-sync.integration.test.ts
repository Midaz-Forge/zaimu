import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import type { ChainActivity, ChainExplorer, ChainMovement } from "../domain/explorer";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));
// The verified list vouches for USDC only; "0xfake" copies its symbol and is listed nowhere.
mock.module("../infra/token-list", () => ({
	indexListings: () => new Map(),
	loadTokenList: async () => new Map([["0xusdc", { name: "USDC", symbol: "usdc" }]]),
}));

const { addAddresses, enqueueDueChainSyncs, listAddresses, removeAddress } =
	await import("../application/addresses");
const { decideToken, listReviews, resolveDuplicate } = await import("../application/reviews");
const { syncAddress } = await import("../application/sync-address");
const { tokenIdentity } = await import("../application/token-identity");
const { getAccountBalancesAtDates } =
	await import("~/modules/accounts/application/get-monetary-balances-at-dates");

const one = "0x1111111111111111111111111111111111111111";
const two = "0x2222222222222222222222222222222222222222";
const stranger = "0x9999999999999999999999999999999999999999";
const native = { contract: null, decimals: 18, name: "Ether", symbol: "ETH" };
const usdc = { contract: "0xusdc", decimals: 6, name: "USD Coin", symbol: "USDC" };
const fake = { contract: "0xfake", decimals: 6, name: "USD Coin", symbol: "USDC" };
const move = (
	direction: "IN" | "OUT",
	token: ChainMovement["token"],
	amount: string,
	counterparty: string | null = stranger,
): ChainMovement => ({ amount, counterparty, direction, token });
const activity = (
	hash: string,
	movements: ChainMovement[],
	extra: Partial<ChainActivity> = {},
): ChainActivity => ({ at: "2026-03-10T15:00:00.000Z", failed: false, fee: null, hash, movements, ...extra });

/** Chain as an explorer would tell it, per address. */
let chain: Record<string, ChainActivity[]> = {};
let held: Record<string, { amount: string; contract: string | null }[]> = {};
const explorer: ChainExplorer = {
	async *activity(_network, address, cursor) {
		const all = chain[address] ?? [];
		// Overlaps by one on purpose: a source may repeat, the engine must not.
		const from = Math.max(Number(cursor ?? 0) - 1, 0);
		for (let index = from; index < all.length; index += 2)
			yield {
				activities: all.slice(index, index + 2),
				cursor: String(Math.min(index + 2, all.length)),
			};
	},
	balances: async (_network, address) => held[address] ?? [],
	id: "fake",
	supports: () => true,
};
const sync = async (address: string) => {
	const target = (await listAddresses("owner")).find(row => row.address === address)!;
	await syncAddress(target.id, { explorerOf: () => explorer, identityOf: tokenIdentity });
	const after = (await listAddresses("owner")).find(row => row.address === address)!;
	if (after.status !== "IDLE") throw new Error(`Sync ended as ${after.status}: ${after.error}`);
};
const link = (financialAccountId: string, address: string, networkIds = ["net-eth"]) =>
	addAddresses("owner", { address, financialAccountId, networkIds });
const entries = () =>
	queryRaw<Record<string, unknown>>(
		`SELECT "type"::text AS "type",trim_scale("amount")::text AS "amount","bookingCurrency" AS "asset","originFinancialAccountId" AS "from","destinationFinancialAccountId" AS "to",trim_scale("destinationAmount")::text AS "received","destinationCurrency" AS "receivedAsset" FROM "Transaction" ORDER BY "createdAt","id"`,
	);
const balance = async (accountId: string, assetCode: string) => {
	const rows = await getAccountBalancesAtDates("owner", [new Date()], [accountId]);
	const row = rows.find(entry => entry.assetCode === assetCode && entry.networkId === "net-eth");
	return row ? Number(row.balance) : null;
};
const typed = (id: string, amount: string, date = "2026-03-11") =>
	queryRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","currency","bookingCurrency","date","description","originFinancialAccountId","originNetworkId") VALUES ($1,'owner','EXPENSE',$2::numeric,'USDC','USDC',$3::date,'Digitada','wallet','net-eth')`,
		[id, amount, date],
	);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
			await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
		for (const script of ["account-transfer-guards.sql", "data-sharing.sql"])
			await client.query(
				await Bun.file(
					new URL(`../../../../../packages/sql/scripts/${script}`, import.meta.url),
				).text(),
			);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" (id,email,name) VALUES ('owner','chain-owner@test.invalid','Owner'),('other','chain-other@test.invalid','Other')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status","chainId","coingeckoId") VALUES ('net-eth','Ethereum','ethereum','APPROVED','1','ethereum'),('net-arb','Arbitrum','arbitrum','APPROVED','42161','arbitrum-one')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetworkAsset" ("networkId","assetCode","native") VALUES ('net-eth','ETH',true)`,
	);
}, 60_000);
beforeEach(async () => {
	chain = {};
	held = {};
	await queryRaw(`DELETE FROM "FinancialAccount" WHERE "userId" IN ('owner','other')`);
	await queryRaw(`DELETE FROM "Transaction"`);
	await queryRaw(`DELETE FROM "CryptoTokenDecision"`);
	await queryRaw(
		`INSERT INTO "FinancialAccount" (id,"userId",name,type) VALUES ('wallet','owner','Wallet','CRYPTO'),('cold','owner','Cold','CRYPTO'),('bank','owner','Bank','CHECKING'),('foreign','other','Foreign','CRYPTO')`,
	);
});
afterAll(() => closeDatabase());

describe("addresses", () => {
	test("one account holds an address on several networks, each only once per user", async () => {
		await link("wallet", one.toUpperCase().replace("0X", "0x"), ["net-eth", "net-arb"]);
		const rows = await listAddresses("owner");
		expect(rows.map(row => [row.networkId, row.address]).sort()).toEqual([
			["net-arb", one],
			["net-eth", one],
		]);
		await expect(link("cold", one)).rejects.toThrow("já está vinculado");
		await expect(link("wallet", "nope")).rejects.toThrow("inválido");
		await expect(link("bank", two)).rejects.toThrow("contas cripto");
		await expect(link("foreign", two)).rejects.toThrow("não encontrada");
		await expect(removeAddress("other", rows[0]!.id)).rejects.toThrow("não encontrado");
		expect(await listAddresses("other")).toEqual([]);
	});

	test("abandoned leases and overdue reads are queued again", async () => {
		await link("wallet", one);
		await queryRaw(
			`UPDATE "CryptoAccountAddress" SET "status"='RUNNING',"lockedUntil"=now()-interval '1 minute'`,
		);
		await enqueueDueChainSyncs();
		expect((await listAddresses("owner"))[0]!.status).toBe("QUEUED");
	});
});

describe("history", () => {
	test("records movements exactly, fees apart, and nothing twice", async () => {
		chain[one] = [
			activity("a", [move("IN", native, "2.000000000000000001")]),
			activity("b", [move("OUT", native, "0.5")], { fee: "0.01" }),
			activity("c", [move("IN", usdc, "100")]),
			activity("d", [move("OUT", usdc, "40")], { fee: "0.02" }),
			activity("e", [move("OUT", usdc, "7")], { failed: true, fee: "0.03" }),
		];
		held[one] = [
			{ amount: "1.440000000000000001", contract: null },
			{ amount: "60", contract: "0xusdc" },
		];
		await link("wallet", one);
		await sync(one);
		await sync(one);
		const rows = await entries();
		expect(rows.map(row => [row.type, row.amount, row.asset])).toEqual([
			["INCOME", "2.000000000000000001", "ETH"],
			["EXPENSE", "0.51", "ETH"],
			["INCOME", "100", "USDC"],
			["EXPENSE", "40", "USDC"],
			["EXPENSE", "0.03", "ETH"],
		]);
		expect(await balance("wallet", "USDC")).toBe(60);
		// The history alone reaches the explorer's balance: no adjustment was needed.
		expect(await queryRaw(`SELECT 1 FROM "BalanceAdjustment"`)).toHaveLength(0);
	});

	test("settles what the history cannot show with the explorer's balance", async () => {
		chain[one] = [activity("a", [move("IN", usdc, "100")])];
		held[one] = [{ amount: "103.5", contract: "0xusdc" }];
		await link("wallet", one);
		await sync(one);
		expect(await balance("wallet", "USDC")).toBe(103.5);
		held[one] = [{ amount: "104", contract: "0xusdc" }];
		await sync(one);
		expect(await balance("wallet", "USDC")).toBe(104);
	});

	test("a balance read before its movement is final counts it once", async () => {
		const at = new Date().toISOString();
		chain[one] = [activity("a", [move("IN", usdc, "100")])];
		held[one] = [{ amount: "70", contract: "0xusdc" }];
		await link("wallet", one);
		await sync(one);
		expect(await balance("wallet", "USDC")).toBe(70);
		chain[one].push(activity("b", [move("OUT", usdc, "30")], { at }));
		await sync(one);
		expect(await balance("wallet", "USDC")).toBe(70);
		expect(await entries()).toHaveLength(2);
	});

	test("a trade is one entry", async () => {
		chain[one] = [
			activity("a", [move("OUT", usdc, "100"), move("IN", native, "0.04")], { fee: "0.001" }),
		];
		await link("wallet", one);
		await sync(one);
		expect(await entries()).toEqual([
			{
				amount: "100",
				asset: "USDC",
				from: "wallet",
				received: "0.04",
				receivedAsset: "ETH",
				to: "wallet",
				type: "TRANSFER",
			},
		]);
	});

	for (const order of [
		[one, two],
		[two, one],
	])
		test(`own wallets become one transfer, read ${order[0] === one ? "sender" : "receiver"} first`, async () => {
			chain[one] = [activity("a", [move("OUT", native, "1", two)], { fee: "0.01" })];
			chain[two] = [activity("a", [move("IN", native, "1", one)])];
			await link("wallet", one);
			await link("cold", two);
			for (const address of order) await sync(address);
			expect(await entries()).toEqual([
				{
					amount: "1.01",
					asset: "ETH",
					from: "wallet",
					received: "1",
					receivedAsset: "ETH",
					to: "cold",
					type: "TRANSFER",
				},
			]);
		});

	test("coins moved inside one account only cost their fee", async () => {
		chain[one] = [activity("a", [move("OUT", native, "1", two)], { fee: "0.01" })];
		chain[two] = [activity("a", [move("IN", native, "1", one)])];
		await link("wallet", one);
		await sync(one);
		await link("wallet", two);
		await sync(two);
		expect((await entries()).map(row => [row.type, row.amount, row.asset])).toEqual([
			["EXPENSE", "0.01", "ETH"],
		]);
	});
});

describe("reconciliation", () => {
	test("links the entry the user typed instead of repeating it", async () => {
		await typed("manual", "40");
		chain[one] = [activity("a", [move("OUT", usdc, "40")]), activity("b", [move("OUT", usdc, "40")])];
		await link("wallet", one);
		await sync(one);
		// One typed entry answers for one movement; the second is a real second payment.
		expect(await entries()).toHaveLength(2);
	});

	test("asks about a near match and follows the answer", async () => {
		await typed("manual", "40.1");
		chain[one] = [activity("a", [move("OUT", usdc, "40")])];
		await link("wallet", one);
		await sync(one);
		const { duplicates } = await listReviews("owner");
		expect(duplicates).toMatchObject([
			{ amount: expect.stringMatching(/^40(\.0+)?$/), entryDescription: "Digitada" },
		]);
		expect(await entries()).toHaveLength(1);
		await expect(resolveDuplicate("other", duplicates[0]!.id, "POST")).rejects.toThrow("não encontrada");
		await resolveDuplicate("owner", duplicates[0]!.id, "POST");
		expect(await entries()).toHaveLength(2);
		expect((await listReviews("owner")).duplicates).toEqual([]);
	});

	test("linking an address again finds the entries it left behind", async () => {
		chain[one] = [
			activity("a", [move("IN", native, "2")]),
			activity("b", [move("OUT", native, "1")], { fee: "0.01" }),
			activity("c", [], { fee: "0.002" }),
			activity("d", [move("OUT", native, "0.5"), move("IN", usdc, "900")], { fee: "0.01" }),
		];
		await link("wallet", one);
		await sync(one);
		const before = await entries();
		await removeAddress("owner", (await listAddresses("owner"))[0]!.id);
		expect(await entries()).toEqual(before);
		await link("wallet", one);
		await sync(one);
		expect(await entries()).toEqual(before);
	});
});

describe("tokens", () => {
	test("a copied symbol waits for the user and stays out of the balance", async () => {
		chain[one] = [activity("a", [move("IN", fake, "5000")]), activity("b", [move("IN", usdc, "10")])];
		await link("wallet", one);
		await sync(one);
		expect(await balance("wallet", "USDC")).toBe(10);
		expect((await listReviews("owner")).tokens).toMatchObject([
			{ contract: "0xfake", count: 1, decimals: 6, ignored: false },
		]);
		await decideToken("owner", { assetCode: null, contract: "0xfake", networkId: "net-eth" });
		expect((await listReviews("owner")).tokens).toMatchObject([{ contract: "0xfake", ignored: true }]);
		expect(await entries()).toHaveLength(1);
	});

	test("a token the sync saw on a restricted network is accepted there", async () => {
		await queryRaw(`UPDATE "CryptoNetwork" SET "allowedAssetCodes"=ARRAY['ETH'] WHERE "id"='net-eth'`);
		try {
			const [before] = await queryRaw<{ version: number }>(
				`SELECT "version" FROM "CryptoNetwork" WHERE "id"='net-eth'`,
			);
			chain[one] = [activity("a", [move("IN", usdc, "5"), move("IN", native, "1")])];
			await link("wallet", one);
			await sync(one);
			expect((await entries()).map(row => row.asset)).toEqual(["ETH"]);
			await decideToken("owner", { assetCode: "USDC", contract: "0xusdc", networkId: "net-eth" });
			expect(
				await queryRaw(
					`SELECT "allowedAssetCodes","version" FROM "CryptoNetwork" WHERE "id"='net-eth'`,
				),
			).toEqual([{ allowedAssetCodes: ["ETH", "USDC"], version: before!.version + 1 }]);
			expect((await entries()).map(row => row.asset).sort()).toEqual(["ETH", "USDC"]);
		} finally {
			await queryRaw(`UPDATE "CryptoNetwork" SET "allowedAssetCodes"='{}' WHERE "id"='net-eth'`);
		}
	});

	test("creating an asset from a restricted network adds it to the accepted list", async () => {
		await queryRaw(`UPDATE "CryptoNetwork" SET "allowedAssetCodes"=ARRAY['ETH'] WHERE "id"='net-eth'`);
		try {
			chain[one] = [activity("a", [move("IN", fake, "5")])];
			await link("wallet", one);
			await sync(one);
			await decideToken("owner", {
				contract: "0xfake",
				networkId: "net-eth",
				newAsset: {
					baseAssetCode: null,
					baseAssetUnits: null,
					code: "MESOX",
					decimals: 6,
					name: "NextMeso",
					pegCurrency: "USD",
				},
			});
			expect(
				await queryRaw(`SELECT "allowedAssetCodes" FROM "CryptoNetwork" WHERE "id"='net-eth'`),
			).toEqual([{ allowedAssetCodes: ["ETH", "MESOX"] }]);
			expect((await entries()).map(row => [row.amount, row.asset])).toEqual([["5", "MESOX"]]);
		} finally {
			await queryRaw(`UPDATE "CryptoNetwork" SET "allowedAssetCodes"='{}' WHERE "id"='net-eth'`);
		}
	});

	test("naming a token records what was waiting and what comes next", async () => {
		chain[one] = [activity("a", [move("IN", fake, "5")])];
		await link("wallet", one);
		await sync(one);
		await decideToken("owner", { assetCode: "USDT", contract: "0xfake", networkId: "net-eth" });
		chain[one].push(activity("b", [move("IN", fake, "6")]));
		await sync(one);
		expect((await entries()).map(row => [row.amount, row.asset])).toEqual([
			["5", "USDT"],
			["6", "USDT"],
		]);
	});

	test("creating an asset from the review settles the token in the same action", async () => {
		chain[one] = [activity("a", [move("IN", fake, "5")])];
		await link("wallet", one);
		await sync(one);
		await decideToken("owner", {
			contract: "0xfake",
			networkId: "net-eth",
			newAsset: {
				baseAssetCode: null,
				baseAssetUnits: null,
				code: "MUSDX",
				decimals: 6,
				name: "MetaMask USD",
				pegCurrency: "USD",
			},
		});
		expect((await entries()).map(row => [row.amount, row.asset])).toEqual([["5", "MUSDX"]]);
		expect((await listReviews("owner")).tokens).toEqual([]);
		expect(
			await queryRaw(`SELECT "status","userId","pegCurrency" FROM "Asset" WHERE "code"='MUSDX'`),
		).toEqual([{ pegCurrency: "USD", status: "PENDING", userId: "owner" }]);
		expect(await queryRaw(`SELECT 1 FROM "CryptoAssetProposal" WHERE "assetCode"='MUSDX'`)).toHaveLength(
			1,
		);
	});

	test("a review cannot choose an existing asset and create one at the same time", async () => {
		await expect(
			decideToken("owner", {
				assetCode: "USDT",
				contract: "0xfake",
				networkId: "net-eth",
				newAsset: {
					baseAssetCode: null,
					baseAssetUnits: null,
					code: "BOTHX",
					decimals: 6,
					name: "Both",
					pegCurrency: "USD",
				},
			}),
		).rejects.toThrow("não ambos");
	});
});
