import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { convertAssetAmount, getAssetQuote } from "../infra/asset-exchange";

beforeAll(async () => {
	const client = new Client({ connectionString: requireFixtureUrl("DATABASE_TEST_URL") });
	await client.connect();
	try {
		await installContractFixture(client, contract);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "Asset" ("code","kind","name","decimals","quoteProvider") VALUES ('USDC','CRYPTO','USDC',6,'coinbase:USDC')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('ethereum','Ethereum','ethereum','APPROVED'),('linea','Linea','linea','APPROVED'),('mine','Mine','mine','PENDING')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetworkAsset" ("networkId","assetCode","quoteCoinId") VALUES ('ethereum','USDC',NULL),('linea','USDC','linea-usdc')`,
	);
	await queryRaw(
		`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('issued','USDC','USD','2026-03-02',1,'2026-03-02','coinbase:USDC'),('bridged','USDC','USD','2026-03-02',0.9,'2026-03-02','defillama:linea-usdc')`,
	);
});
afterAll(() => closeDatabase());

const date = "2026-03-02";

test("the same asset is worth its own price on each network", async () => {
	expect(await convertAssetAmount("100", "USDC", "USD", date, { from: "ethereum" })).toBe("100.00");
	expect(await convertAssetAmount("100", "USDC", "USD", date, { from: "linea" })).toBe("90.00");
	expect(await convertAssetAmount("90", "USD", "USDC", date, { to: "linea" })).toBe("100.000000");
});

test("networks without a version of their own, and requests without a network, use the asset quote", async () => {
	expect(await convertAssetAmount("100", "USDC", "USD", date, { from: "mine" })).toBe("100.00");
	expect(await convertAssetAmount("100", "USDC", "USD", date)).toBe("100.00");
});

test("an alias follows its base on each network, and a peg still prices assets without a market", async () => {
	await queryRaw(
		`INSERT INTO "Asset" ("code","kind","name","decimals","baseAssetCode","pegCurrency") VALUES ('USDCE','CRYPTO','Bridged',6,'USDC',NULL),('PEGGED','CRYPTO','Pegged',6,NULL,'USD')`,
	);
	// Snapshots are stored under the alias code, with the provider identity of its base.
	await queryRaw(
		`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") SELECT 'alias-'||"id",'USDCE',"quoteCurrency","date","price","sourceTime","provider" FROM "AssetQuoteSnapshot" WHERE "assetCode"='USDC'`,
	);
	expect(await convertAssetAmount("100", "USDCE", "USD", date, { from: "ethereum" })).toBe("100.00");
	expect(await convertAssetAmount("100", "USDCE", "USD", date, { from: "linea" })).toBe("90.00");
	expect(await convertAssetAmount("100", "PEGGED", "USD", date, { from: "linea" })).toBe("100.00");
});

test("concurrent requests for two networks are never merged", async () => {
	const [issued, bridged] = await Promise.all([
		getAssetQuote(date, "USDC", "USD", "ethereum"),
		getAssetQuote(date, "USDC", "USD", "linea"),
	]);
	expect([Number(issued.price), Number(bridged.price)]).toEqual([1, 0.9]);
});
