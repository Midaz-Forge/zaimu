import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { requireFixtureUrl } from "../../../scripts/testing/fixture";
import contract from "../migrations/snapshots/402d0c2fd6b30dce257b914d99954ccdbe253e76d4521f840c26a35dff2296d9/contract.json";
import { installContractFixture } from "./contract-fixture";

const identities = readFileSync(
	new URL("../migrations/app/20261229T0426_crypto_network_catalog/identities.sql", import.meta.url),
	"utf8",
);

test("seeded networks get their public identities and removed ones are not recreated", async () => {
	const client = new Client({ connectionString: requireFixtureUrl("DATABASE_TEST_URL") });
	await client.connect();
	try {
		await client.query("BEGIN");
		await installContractFixture(client, contract);
		await client.query(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('crypto-network-bitcoin','Bitcoin','bitcoin','APPROVED'),('crypto-network-base','Base','base','APPROVED'),('crypto-network-litecoin','Litecoin','litecoin','APPROVED')`,
		);
		await client.query(identities);
		expect(
			(await client.query(`SELECT "id","coingeckoId","chainId" FROM "CryptoNetwork" ORDER BY "id"`))
				.rows,
		).toEqual([
			{ chainId: "8453", coingeckoId: "base", id: "crypto-network-base" },
			{ chainId: null, coingeckoId: "ordinals", id: "crypto-network-bitcoin" },
			{ chainId: null, coingeckoId: null, id: "crypto-network-litecoin" },
		]);
		expect((await client.query(`SELECT * FROM "CryptoNetworkAsset"`)).rows).toEqual([
			{ assetCode: "LTC", native: true, networkId: "crypto-network-litecoin" },
		]);
	} finally {
		await client.query("ROLLBACK");
		await client.end();
	}
});
