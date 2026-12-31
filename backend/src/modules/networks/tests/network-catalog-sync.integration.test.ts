import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { saveAccountHoldings } from "../../accounts/application/account-holdings";
import { listNetworkCatalog } from "../application/list-network-catalog";
import type { SourceNetwork } from "../application/network-catalog-sources";
import { proposeNetwork } from "../application/network-proposals";
import { assertNetworkAcceptsHolding, assertNetworkRoute } from "../application/network-rules";
import { storeNetworkCatalog } from "../application/sync-network-catalog";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const network = (
	name: string,
	coingeckoId: string | null,
	chainId: string | null,
	codes: string[] = [],
): SourceNetwork => ({
	assets: codes.map(code => ({ code, isDefault: false, native: false, quoteCoinId: null })),
	chainId,
	coingeckoId,
	iconUrl: `https://img.test/${chainId}.png`,
	name,
	normalizedName: name.toLowerCase(),
});
const coins = [
	{ code: "NXPC", coinId: "nexpace", decimals: 18, name: "Nexpace" },
	{ code: "MINE", coinId: "other", decimals: 18, name: "Other" },
	{ code: "LONG", coinId: "x".repeat(40), decimals: 18, name: "Long" },
];
const source = [
	network("Avalanche", "avalanche", "43114", ["USDC"]),
	network("Polygon POS", "polygon-pos", "137", ["USDC", "ETH"]),
	network("Base", "base", "8453"),
	network("Henesys", "henesys", "68414"),
	network("Camino", null, "500"),
];
const catalog = async () =>
	new Map((await listNetworkCatalog("owner")).map(row => [row.chainId ?? row.name, row]));

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" ("id","email","name","role") VALUES ('owner','owner@test.invalid','Owner','USER'),('admin','admin@test.invalid','Admin','ADMIN')`,
	);
	await queryRaw(
		`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('ETH','CRYPTO','Ether',18),('MINE','CRYPTO','Admin coin',4)`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status","coingeckoId") VALUES ('polygon','Polygon','polygon','APPROVED','polygon-pos'),('base','Base','base','APPROVED',NULL),('litecoin','Litecoin','litecoin','APPROVED',NULL)`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetworkAsset" ("networkId","assetCode","native") VALUES ('litecoin','LTC',true),('polygon','OLD',false)`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('wallet','owner','Wallet','CRYPTO')`,
	);
});
afterAll(() => closeDatabase());

test("the sync links stored networks, creates the others and refreshes known assets", async () => {
	expect(await storeNetworkCatalog({ coins, networks: source })).toEqual({
		assets: 3,
		created: 3,
		updated: 2,
	});
	const rows = await catalog();
	expect(rows.get("137")).toMatchObject({
		id: "polygon",
		knownAssetCodes: ["ETH", "USDC"],
		name: "Polygon",
	});
	expect(rows.get("8453")?.id).toBe("base");
	expect(rows.get("Litecoin")).toMatchObject({ knownAssetCodes: ["LTC"], nativeAssetCode: "LTC" });
	expect(rows.get("68414")).toMatchObject({
		allowedAssetCodes: ["NXPC", "NESO"],
		allowedDestinationIds: [rows.get("43114")?.id],
		knownAssetCodes: ["NESO"],
	});
});

test("native coins become assets with a market quote, keeping what an admin stored", async () => {
	expect(
		await queryRaw(
			`SELECT "code","name","decimals","quoteProvider","baseAssetCode" FROM "Asset" WHERE "code" IN ('NESO','NXPC','MINE','LONG') ORDER BY "code"`,
		),
	).toEqual([
		{ baseAssetCode: null, code: "LONG", decimals: 18, name: "Long", quoteProvider: null },
		{ baseAssetCode: null, code: "MINE", decimals: 4, name: "Admin coin", quoteProvider: null },
		{ baseAssetCode: "NXPC", code: "NESO", decimals: 18, name: "NextMeso", quoteProvider: null },
		{
			baseAssetCode: null,
			code: "NXPC",
			decimals: 18,
			name: "Nexpace",
			quoteProvider: "defillama:nexpace",
		},
	]);
	const henesys = (await catalog()).get("68414")!;
	await assertNetworkAcceptsHolding("wallet", "NESO", henesys.id);
	await saveAccountHoldings("wallet", [
		{ assetCode: "NXPC", balance: "1.5", networkId: henesys.id },
		{ assetCode: "NESO", balance: "2", networkId: henesys.id },
	]);
	expect(
		await queryRaw(
			`SELECT "assetCode","balance"::text AS balance FROM "BalanceAdjustment" WHERE "assetCode" IN ('NESO','NXPC') ORDER BY "assetCode"`,
		),
	).toEqual([
		{ assetCode: "NESO", balance: "2.000000000000000000" },
		{ assetCode: "NXPC", balance: "1.500000000000000000" },
	]);
});

test("it runs once a day and never undoes an admin edit", async () => {
	expect(await storeNetworkCatalog({ coins, networks: source })).toBeNull();
	const henesys = (await catalog()).get("68414")!;
	await proposeNetwork(
		"admin",
		henesys.id,
		"UPDATE",
		{ allowedAssetCodes: [], allowedDestinationIds: ["polygon"], name: "MapleStory" },
		{ autoApprove: true },
	);
	expect(await storeNetworkCatalog({ coins, networks: source }, { force: true })).toEqual({
		assets: 0,
		created: 0,
		updated: 5,
	});
	expect((await catalog()).get("68414")).toMatchObject({
		allowedAssetCodes: [],
		allowedDestinationIds: ["polygon"],
		id: henesys.id,
		name: "MapleStory",
	});
});

test("the sync moves the default network of an asset and stores where it is priced apart", async () => {
	await queryRaw(`UPDATE "CryptoNetworkAsset" SET "isDefault"=true WHERE "networkId"='litecoin'`);
	const [avalanche, polygon, ...others] = source;
	const updated = [
		{
			...avalanche!,
			assets: [{ code: "LTC", isDefault: true, native: false, quoteCoinId: null }],
		},
		{
			...polygon!,
			assets: [{ code: "USDC", isDefault: false, native: false, quoteCoinId: "polygon-usdc" }],
		},
		...others,
	];
	const events = async () =>
		(await queryRaw(`SELECT 1 FROM "OutboxEvent" WHERE "eventType"='invalidate-all'`)).length;
	const before = await events();
	await storeNetworkCatalog({ coins, networks: updated }, { force: true });
	expect((await catalog()).get("43114")?.defaultAssetCodes).toEqual(["LTC"]);
	expect((await catalog()).get("Litecoin")?.defaultAssetCodes).toEqual([]);
	expect(
		await queryRaw(`SELECT "quoteCoinId" FROM "CryptoNetworkAsset" WHERE "networkId"='polygon'`),
	).toEqual([{ quoteCoinId: "polygon-usdc" }]);
	expect(await events()).toBe(before + 1);
	await storeNetworkCatalog({ coins, networks: updated }, { force: true });
	expect(await events()).toBe(before + 1);
});

test("known assets never block; only admin lists do, and existing records stay valid", async () => {
	const rows = await catalog();
	const avalanche = rows.get("43114")!.id;
	const henesys = rows.get("68414")!.id;
	await assertNetworkAcceptsHolding("wallet", "ETH", avalanche);
	await assertNetworkRoute(avalanche, henesys);
	await queryRaw(
		`INSERT INTO "CryptoAccountHolding" ("financialAccountId","assetCode","networkId") VALUES ('wallet','ETH',$1)`,
		[henesys],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","currency","bookingCurrency","originFinancialAccountId","destinationFinancialAccountId","originNetworkId","destinationNetworkId","date") VALUES ('old','owner','TRANSFER',1,'ETH','ETH','wallet','wallet',$1,'base','2026-01-01')`,
		[henesys],
	);
	await proposeNetwork(
		"admin",
		henesys,
		"UPDATE",
		{ allowedAssetCodes: ["NXPC"], allowedDestinationIds: [avalanche], name: "Henesys" },
		{ autoApprove: true },
	);
	await assertNetworkAcceptsHolding("wallet", "NXPC", henesys);
	await assertNetworkAcceptsHolding("wallet", "ETH", henesys);
	await expect(assertNetworkAcceptsHolding("wallet", "USDC", henesys)).rejects.toThrow(
		"aceita apenas NXPC",
	);
	await assertNetworkRoute(henesys, avalanche);
	await assertNetworkRoute(henesys, henesys);
	await assertNetworkRoute(henesys, "base", "old");
	await expect(assertNetworkRoute(henesys, "base")).rejects.toThrow("só transfere para Avalanche");
});

test("a rename without lists keeps the restrictions, and destinations must be other approved networks", async () => {
	const henesys = (await catalog()).get("68414")!;
	await proposeNetwork("admin", henesys.id, "UPDATE", { name: "Henesys L1" }, { autoApprove: true });
	expect((await catalog()).get("68414")).toMatchObject({ allowedAssetCodes: ["NXPC"], name: "Henesys L1" });
	for (const id of [henesys.id, "missing"])
		await expect(
			proposeNetwork("admin", henesys.id, "UPDATE", {
				allowedDestinationIds: [id],
				name: "Henesys L1",
			}),
		).rejects.toThrow();
});
