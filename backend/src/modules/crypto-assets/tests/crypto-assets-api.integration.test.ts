import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
let currentUser = "admin";
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => currentUser }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => currentUser }));

const { CryptoAssetsController } = await import("../infra/elysia/CryptoAssetsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(CryptoAssetsController);
const call = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost/crypto-assets${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		await client.query(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('evm','EVM','evm','APPROVED'),('avalanche','Avalanche','avalanche','APPROVED')`,
		);
		await client.query(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('NXPC','CRYPTO','Nexpace',18),('NESO','CRYPTO','NextMeso',18)`,
		);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" ("id","email","name","role") VALUES ('admin','admin@test.invalid','Admin','ADMIN'),('owner','owner@test.invalid','Owner','USER')`,
	);
});
afterAll(() => closeDatabase());

test("network quote routes are administrator-only", async () => {
	currentUser = "owner";
	for (const [method, path, body] of [
		["GET", "/NXPC/network-quotes", undefined],
		[
			"PUT",
			"/NXPC/network-quotes/evm",
			{ baseAssetCode: null, baseAssetUnits: null, baseNetworkId: null, pegCurrency: null },
		],
		["DELETE", "/NXPC/network-quotes/evm", undefined],
	] as const) {
		const response = await call(method, path, body);
		expect(response.status).toBe(403);
	}
	currentUser = "admin";
	const list = await call("GET", "/NXPC/network-quotes");
	expect(list.status).toBe(200);
	expect(await list.json()).toEqual([]);
});

test("admin saves, lists, rejects cycles and removes network quote rules over HTTP", async () => {
	currentUser = "admin";
	const created = await call("PUT", "/NXPC/network-quotes/evm", {
		baseAssetCode: "NXPC",
		baseAssetUnits: null,
		baseNetworkId: "avalanche",
		pegCurrency: null,
	});
	expect(created.status).toBe(200);
	expect(await created.json()).toEqual({
		assetCode: "NXPC",
		baseAssetCode: "NXPC",
		baseAssetUnits: null,
		baseNetworkId: "avalanche",
		networkId: "evm",
		networkName: "EVM",
		pegCurrency: null,
	});
	const invalid = await call("PUT", "/NXPC/network-quotes/avalanche", {
		baseAssetCode: null,
		baseAssetUnits: "10",
		baseNetworkId: null,
		pegCurrency: null,
	});
	expect(invalid.status).toBe(400);
	const cycle = await call("PUT", "/NXPC/network-quotes/avalanche", {
		baseAssetCode: "NXPC",
		baseAssetUnits: null,
		baseNetworkId: "evm",
		pegCurrency: null,
	});
	expect(cycle.status).toBe(400);
	expect(await cycle.json()).toMatchObject({ message: expect.stringContaining("ciclo") });
	const list = await call("GET", "/NXPC/network-quotes");
	expect((await list.json()) as unknown[]).toHaveLength(1);
	const removed = await call("DELETE", "/NXPC/network-quotes/evm");
	expect(removed.status).toBe(200);
	expect(await removed.json()).toEqual({ assetCode: "NXPC", networkId: "evm" });
	expect((await call("DELETE", "/NXPC/network-quotes/evm")).status).toBe(404);
});

test("manual quotes can be scoped to a network rule over HTTP", async () => {
	currentUser = "admin";
	const rule = await call("PUT", "/NESO/network-quotes/evm", {
		baseAssetCode: null,
		baseAssetUnits: null,
		baseNetworkId: null,
		pegCurrency: null,
	});
	expect(rule.status).toBe(200);
	const saved = await call("PUT", "/NESO/quotes/2026-01-02?networkId=evm", {
		price: "2.5",
		quoteCurrency: "USD",
	});
	expect(saved.status).toBe(200);
	expect(await saved.json()).toEqual({ date: "2026-01-02", price: "2.5", quoteCurrency: "USD" });
	const listed = await call("GET", "/NESO/quotes?networkId=evm");
	expect(await listed.json()).toEqual([{ date: "2026-01-02", price: "2.5", quoteCurrency: "USD" }]);
	const emptyGlobal = await call("GET", "/NESO/quotes");
	expect(await emptyGlobal.json()).toEqual([]);
	currentUser = "owner";
	expect(
		(await call("PUT", "/NESO/quotes/2026-01-03?networkId=evm", { price: "3", quoteCurrency: "USD" }))
			.status,
	).toBe(403);
	currentUser = "admin";
	expect((await call("DELETE", "/NESO/quotes/2026-01-02?networkId=evm")).status).toBe(200);
});
