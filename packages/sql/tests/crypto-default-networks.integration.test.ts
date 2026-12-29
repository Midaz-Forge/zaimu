import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { requireFixtureUrl } from "../../../scripts/testing/fixture";
import contract from "../migrations/snapshots/6c5e61138f12d9e80c52f1b11fd3b16ff03781ea4706bf97e3a476ef52f9aa3c/contract.json";
import { installContractFixture } from "./contract-fixture";

const defaults = readFileSync(
	new URL("../migrations/app/20261229T0548_crypto_network_quotes/default-networks.sql", import.meta.url),
	"utf8",
);

test("native assets of existing networks get their default network and the catalog is synced again", async () => {
	const client = new Client({ connectionString: requireFixtureUrl("DATABASE_TEST_URL") });
	await client.connect();
	try {
		await client.query("BEGIN");
		await installContractFixture(client, contract);
		await client.query(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status","syncedAt") VALUES ('crypto-network-bitcoin','Bitcoin','bitcoin','APPROVED',now()),('crypto-network-litecoin','Litecoin','litecoin','APPROVED',NULL)`,
		);
		await client.query(
			`INSERT INTO "CryptoNetworkAsset" ("networkId","assetCode","native") VALUES ('crypto-network-litecoin','LTC',true)`,
		);
		await client.query(defaults);
		expect(
			(
				await client.query(
					`SELECT "assetCode","isDefault" FROM "CryptoNetworkAsset" ORDER BY "assetCode"`,
				)
			).rows,
		).toEqual([
			{ assetCode: "BTC", isDefault: true },
			{ assetCode: "LTC", isDefault: true },
		]);
		expect(
			(await client.query(`SELECT 1 FROM "CryptoNetwork" WHERE "syncedAt" IS NOT NULL`)).rows,
		).toEqual([]);
	} finally {
		await client.query("ROLLBACK");
		await client.end();
	}
});
