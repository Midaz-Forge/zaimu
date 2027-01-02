import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => "owner" }));
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async () => undefined,
}));

const { ChainSyncController } = await import("../infra/ChainSyncController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { createCryptoAssetSuggestion } = await import("~/modules/crypto-assets/application/crypto-assets");

const app = new Elysia().use(GlobalPlugin).use(ChainSyncController);
const decide = (body: unknown) =>
	app.handle(
		new Request("http://localhost/chain-sync/tokens", {
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
const token = {
	baseAssetCode: null,
	baseAssetUnits: null,
	code: "HTTPUSD",
	decimals: 6,
	name: "HTTP USD",
	pegCurrency: "USD",
};
let record = 0;
const pendingRecord = async (contractAddress: string) => {
	record += 1;
	await queryRaw(
		`INSERT INTO "ChainSyncRecord" ("id","addressId","identity","hash","direction","contract","symbol","tokenName","decimals","occurredAt","amount","state","reason") VALUES ($1,'addr-http','identity-'||$2,$2,'IN',$3,'USDC','USD Coin',6,'2026-03-10T15:00:00Z',5,'REVIEW','UNKNOWN_TOKEN')`,
		[`record-${record}`, `hash-${record}`, contractAddress],
	);
};

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" ("id","email","name","role") VALUES ('owner','http-owner@test.invalid','Owner','USER'),('other','http-other@test.invalid','Other','USER'),('admin','http-admin@test.invalid','Admin','ADMIN')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status","chainId") VALUES ('net-eth','Ethereum','ethereum','APPROVED','1')`,
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('wallet-http','owner','Wallet','CRYPTO')`,
	);
	await queryRaw(
		`INSERT INTO "CryptoAccountAddress" ("id","financialAccountId","networkId","address","status") VALUES ('addr-http','wallet-http','net-eth','0x1111111111111111111111111111111111111111','IDLE')`,
	);
});
afterAll(() => closeDatabase());

describe("token review HTTP", () => {
	test("creates a pending asset and settles the token in one request", async () => {
		await pendingRecord("0xhttp-create");
		const response = await decide({ contract: "0xhttp-create", networkId: "net-eth", newAsset: token });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ success: true });
		expect(await queryRaw(`SELECT "status","userId" FROM "Asset" WHERE "code"='HTTPUSD'`)).toEqual([
			{ status: "PENDING", userId: "owner" },
		]);
		expect(
			await queryRaw(`SELECT "assetCode" FROM "CryptoTokenDecision" WHERE "contract"='0xhttp-create'`),
		).toEqual([{ assetCode: "HTTPUSD" }]);
		expect(
			await queryRaw(`SELECT "state" FROM "ChainSyncRecord" WHERE "contract"='0xhttp-create'`),
		).toEqual([{ state: "POSTED" }]);
		expect(
			await queryRaw(
				`SELECT 1 FROM "AppNotification" WHERE "userId"='admin' AND "type"='CRYPTO_ASSET_REVIEW'`,
			),
		).toHaveLength(1);
	});

	test("refuses ambiguous, unknown and private assets", async () => {
		const both = await decide({
			assetCode: "USDC",
			contract: "0xhttp-refuse",
			networkId: "net-eth",
			newAsset: { ...token, code: "BOTHHTTP" },
		});
		expect(both.status).toBe(400);
		const network = await decide({
			assetCode: null,
			contract: "0xhttp-refuse",
			networkId: "missing-network",
		});
		expect(network.status).toBe(404);
		await createCryptoAssetSuggestion("other", { ...token, code: "OTHERHTTP", name: "Other HTTP" });
		const privateAsset = await decide({
			assetCode: "OTHERHTTP",
			contract: "0xhttp-refuse",
			networkId: "net-eth",
		});
		expect(privateAsset.status).toBe(400);
		expect(((await privateAsset.json()) as { error: string }).error).toBe("Selecione um ativo cripto");
	});

	test("ignoring a token answers success", async () => {
		await pendingRecord("0xhttp-ignore");
		const response = await decide({ assetCode: null, contract: "0xhttp-ignore", networkId: "net-eth" });
		expect(response.status).toBe(200);
		expect(
			await queryRaw(`SELECT "state" FROM "ChainSyncRecord" WHERE "contract"='0xhttp-ignore'`),
		).toEqual([{ state: "IGNORED" }]);
	});
});
