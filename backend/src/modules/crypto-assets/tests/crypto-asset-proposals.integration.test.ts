import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const realAuth = await import("~/modules/auth");
let actor = "owner";
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => actor }));

const { CryptoAssetsController } = await import("../infra/elysia/CryptoAssetsController");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const { saveAccountHoldings } = await import("~/modules/accounts/application/account-holdings");
const { resolveAssetKind } = await import("~/modules/transactions/application/transaction-networks");
const { createCryptoAssetSuggestion, listCryptoAssets, updateCryptoAsset } =
	await import("../application/crypto-assets");
const { listCryptoAssetReviewProposals, reviewCryptoAssetProposal } =
	await import("../application/crypto-asset-proposals");
const { assertVisibleAsset, visibleAsset } = await import("../application/visibility");

const app = new Elysia().use(GlobalPlugin).use(CryptoAssetsController);
const call = (as: string, method: string, path: string, body?: unknown) => {
	actor = as;
	return app.handle(
		new Request(`http://localhost${path}`, {
			...(body === undefined
				? { method }
				: {
						body: JSON.stringify(body),
						headers: { "content-type": "application/json" },
						method,
					}),
		}),
	);
};
const suggestion = (code: string, extra: Record<string, unknown> = {}) => ({
	baseAssetCode: null,
	baseAssetUnits: null,
	code,
	decimals: 6,
	name: `Token ${code}`,
	pegCurrency: "USD",
	...extra,
});

describe("crypto asset suggestions", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
		} finally {
			await client.end();
		}
		await queryRaw(
			`INSERT INTO "user" ("id","email","name","role") VALUES ('owner','asset-owner@test.invalid','Owner','USER'),('other','asset-other@test.invalid','Other','USER'),('admin','asset-admin@test.invalid','Admin','ADMIN'),('limit','asset-limit@test.invalid','Limit','USER')`,
		);
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('wallet','other','Wallet','CRYPTO')`,
		);
		await queryRaw(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('net-eth','Ethereum','ethereum','APPROVED')`,
		);
	});
	afterAll(() => closeDatabase());

	test("a user suggestion stays private, notifies admins and publishes when approved", async () => {
		expect(
			await createCryptoAssetSuggestion("owner", suggestion("musd", { name: "MetaMask USD" })),
		).toMatchObject({
			code: "MUSD",
			decimals: 6,
			marketQuote: false,
			name: "MetaMask USD",
			pegCurrency: "USD",
		});
		expect((await listCryptoAssets("owner")).map(asset => asset.code)).toContain("MUSD");
		expect((await listCryptoAssets("other")).map(asset => asset.code)).not.toContain("MUSD");
		expect(await visibleAsset("MUSD", "other")).toBeUndefined();
		await expect(assertVisibleAsset("MUSD", "other")).rejects.toThrow("Ativo inválido");
		expect(await visibleAsset("MUSD", "owner")).toMatchObject({ kind: "CRYPTO" });
		await expect(resolveAssetKind("MUSD", "other")).rejects.toThrow("Ativo inválido");
		expect(await resolveAssetKind("MUSD", "owner")).toBe("CRYPTO");
		await expect(
			saveAccountHoldings("wallet", [{ assetCode: "MUSD", balance: "1", networkId: "net-eth" }]),
		).rejects.toThrow("Ativo inválido");
		await expect(
			updateCryptoAsset("MUSD", {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 6,
				name: "Edited",
				pegCurrency: "USD",
			}),
		).rejects.toThrow("não encontrada");

		const proposal = (await listCryptoAssetReviewProposals()).find(item => item.assetCode === "MUSD")!;
		expect(proposal).toMatchObject({
			authorId: "owner",
			authorName: "Owner",
			decimals: 6,
			name: "MetaMask USD",
			pegCurrency: "USD",
			status: "PENDING",
		});
		expect(
			await queryRaw(
				`SELECT "payload" FROM "AppNotification" WHERE "userId"='admin' AND "type"='CRYPTO_ASSET_REVIEW'`,
			),
		).toMatchObject([{ payload: { assetCode: "MUSD", proposalId: proposal.id } }]);

		expect((await call("owner", "GET", "/crypto-assets/review/proposals")).status).toBe(403);
		expect(
			(
				await call("owner", "POST", `/crypto-assets/review/proposals/${proposal.id}`, {
					action: "APPROVE",
				})
			).status,
		).toBe(403);
		const list = await call("admin", "GET", "/crypto-assets/review/proposals");
		expect(list.status).toBe(200);
		expect((await list.json()) as unknown[]).toContainEqual(
			expect.objectContaining({ assetCode: "MUSD", status: "PENDING" }),
		);
		const approved = await call("admin", "POST", `/crypto-assets/review/proposals/${proposal.id}`, {
			action: "APPROVE",
		});
		expect(approved.status).toBe(200);
		expect(await approved.json()).toEqual({ id: proposal.id, status: "APPROVED" });
		expect((await listCryptoAssets("other")).map(asset => asset.code)).toContain("MUSD");
		expect(await visibleAsset("MUSD", "other")).toMatchObject({ status: "APPROVED" });
		expect(
			await queryRaw(
				`SELECT "payload" FROM "AppNotification" WHERE "userId"='owner' AND "type"='CRYPTO_ASSET_REVIEW_RESULT'`,
			),
		).toMatchObject([{ payload: { assetCode: "MUSD", proposalId: proposal.id, status: "APPROVED" } }]);
		expect(
			await queryRaw(`SELECT 1 FROM "OutboxEvent" WHERE "eventType"='invalidate-all'`),
		).not.toHaveLength(0);
		await expect(reviewCryptoAssetProposal("admin", proposal.id, "APPROVE")).rejects.toThrow(
			"já revisada",
		);
	});

	test("an admin suggestion publishes directly", async () => {
		await createCryptoAssetSuggestion(
			"admin",
			suggestion("ADMINX", { decimals: 18, name: "Admin X", pegCurrency: null }),
		);
		expect((await listCryptoAssets("other")).map(asset => asset.code)).toContain("ADMINX");
		expect(await queryRaw(`SELECT 1 FROM "CryptoAssetProposal" WHERE "assetCode"='ADMINX'`)).toHaveLength(
			0,
		);
	});

	test("rejection requires a reason, keeps the asset private and allows a corrected suggestion", async () => {
		await createCryptoAssetSuggestion("owner", suggestion("ERRX", { name: "Wrong" }));
		const [proposal] = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "CryptoAssetProposal" WHERE "assetCode"='ERRX'`,
		);
		const missingReason = await call("admin", "POST", `/crypto-assets/review/proposals/${proposal!.id}`, {
			action: "REJECT",
		});
		expect(missingReason.status).toBe(400);
		expect(((await missingReason.json()) as { error: string }).error).toContain("motivo");
		expect(
			(await call("admin", "POST", "/crypto-assets/review/proposals/missing", { action: "APPROVE" }))
				.status,
		).toBe(404);
		const rejected = await call("admin", "POST", `/crypto-assets/review/proposals/${proposal!.id}`, {
			action: "REJECT",
			reason: "Símbolo suspeito",
		});
		expect(rejected.status).toBe(200);
		expect(await rejected.json()).toEqual({ id: proposal!.id, status: "REJECTED" });
		expect((await listCryptoAssets("other")).map(asset => asset.code)).not.toContain("ERRX");
		expect((await listCryptoAssets("owner")).map(asset => asset.code)).toContain("ERRX");
		expect(
			await queryRaw(
				`SELECT "payload" FROM "AppNotification" WHERE "userId"='owner' AND "type"='CRYPTO_ASSET_REVIEW_RESULT' AND "payload"->>'assetCode'='ERRX'`,
			),
		).toMatchObject([{ payload: { reason: "Símbolo suspeito", status: "REJECTED" } }]);

		const corrected = await createCryptoAssetSuggestion(
			"owner",
			suggestion("ERRX", { decimals: 8, name: "Fixed", pegCurrency: null }),
		);
		expect(corrected).toMatchObject({ code: "ERRX", decimals: 8, name: "Fixed", pegCurrency: null });
		expect(
			await queryRaw<{ status: string; userId: string }>(
				`SELECT "status","userId" FROM "Asset" WHERE "code"='ERRX'`,
			),
		).toEqual([{ status: "PENDING", userId: "owner" }]);
		expect((await queryRaw(`SELECT 1 FROM "CryptoAssetProposal" WHERE "assetCode"='ERRX'`)).length).toBe(
			2,
		);
	});

	test("conflicts, stale reviews and validation are refused", async () => {
		await createCryptoAssetSuggestion("owner", suggestion("PENDX"));
		await expect(createCryptoAssetSuggestion("other", suggestion("PENDX"))).rejects.toThrow(
			"aguardando revisão",
		);
		await expect(createCryptoAssetSuggestion("other", suggestion("ADMINX"))).rejects.toThrow(
			"já cadastrada",
		);
		await expect(createCryptoAssetSuggestion("owner", suggestion("X"))).rejects.toThrow(
			"Símbolo inválido",
		);
		await expect(createCryptoAssetSuggestion("owner", suggestion("BRL"))).rejects.toThrow(
			"moeda fiduciária",
		);
		await expect(
			createCryptoAssetSuggestion("owner", suggestion("BADPE", { pegCurrency: "US" })),
		).rejects.toThrow("paridade inválida");
		await expect(
			createCryptoAssetSuggestion("owner", suggestion("NAMEL", { name: " " })),
		).rejects.toThrow("nome");
		await expect(
			createCryptoAssetSuggestion("other", suggestion("REFX", { baseAssetCode: "PENDX" })),
		).rejects.toThrow("não encontrada");
		await expect(
			createCryptoAssetSuggestion("owner", suggestion("SELFX", { baseAssetCode: "SELFX" })),
		).rejects.toThrow("dela mesma");

		await createCryptoAssetSuggestion("owner", suggestion("STALX"));
		const [proposal] = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "CryptoAssetProposal" WHERE "assetCode"='STALX'`,
		);
		await queryRaw(`UPDATE "Asset" SET "status"='APPROVED' WHERE "code"='STALX'`);
		await expect(reviewCryptoAssetProposal("admin", proposal!.id, "APPROVE")).rejects.toThrow(
			"já revisada",
		);
	});

	test("a rejected asset already used in the ledger cannot be replaced", async () => {
		await createCryptoAssetSuggestion("owner", suggestion("USEDX"));
		await queryRaw(
			`INSERT INTO "CryptoTokenDecision" ("userId","networkId","contract","assetCode") VALUES ('owner','net-eth','native','USEDX')`,
		);
		const [proposal] = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "CryptoAssetProposal" WHERE "assetCode"='USEDX'`,
		);
		await reviewCryptoAssetProposal("admin", proposal!.id, "REJECT", "Trocado");
		await expect(createCryptoAssetSuggestion("owner", suggestion("USEDX"))).rejects.toThrow(
			"já cadastrada",
		);
	});

	test("a user can have at most twenty pending suggestions", async () => {
		for (let index = 0; index < 20; index++)
			await createCryptoAssetSuggestion("limit", suggestion(`LMT${String(index).padStart(2, "0")}`));
		await expect(createCryptoAssetSuggestion("limit", suggestion("LMT20"))).rejects.toThrow(
			"Aguarde a revisão",
		);
	});
});
