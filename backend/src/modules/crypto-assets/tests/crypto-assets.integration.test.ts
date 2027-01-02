import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { currencyDigits } from "@zaimu/finance/money";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { convertAssetAmount, getAssetQuote } from "../../currencies/infra/asset-exchange";
import {
	deleteCryptoAssetQuote,
	listCryptoAssetQuotes,
	saveCryptoAssetQuote,
} from "../application/crypto-asset-quotes";
import { createCryptoAsset, listCryptoAssets, updateCryptoAsset } from "../application/crypto-assets";
import {
	deleteCryptoNetworkAssetQuote,
	listCryptoNetworkAssetQuotes,
	saveCryptoNetworkAssetQuote,
} from "../application/crypto-network-quotes";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const date = "2026-01-02";

afterAll(() => closeDatabase());

describe("crypto asset editing", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
		} finally {
			await client.end();
		}
		await queryRaw(
			`INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('henesys','Henesys','henesys','APPROVED'),('evm','EVM','evm','APPROVED'),('avalanche','Avalanche','avalanche','APPROVED'),('pendingnet','Pending','pending','PENDING')`,
		);
	});

	test("a price reference to a catalog asset stores both and is quoted from it", async () => {
		const reference = {
			baseAssetCode: "usdc",
			baseAssetUnits: null,
			code: "tstusd",
			decimals: 6,
			name: " Test Dollar ",
			pegCurrency: null,
		};
		expect(await createCryptoAsset(reference)).toEqual({
			baseAssetCode: "USDC",
			baseAssetUnits: null,
			code: "TSTUSD",
			decimals: 6,
			marketQuote: false,
			name: "Test Dollar",
			pegCurrency: null,
		});
		expect((await listCryptoAssets()).map(asset => asset.code)).toEqual(["TSTUSD", "USDC"]);
		expect(currencyDigits("TSTUSD")).toBe(6);
		await queryRaw(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('quote','TSTUSD','USD',$1::date,0.5,$1::timestamp,'coinbase:USDC')`,
			[date],
		);
		expect(await convertAssetAmount("10", "TSTUSD", "USD", date)).toBe("5.00");
	});

	test("editing renames, removes and restores the price reference, retiring cached conversions", async () => {
		const renamed = await updateCryptoAsset("TSTUSD", {
			baseAssetCode: null,
			baseAssetUnits: null,
			decimals: 6,
			name: "Renamed",
			pegCurrency: null,
		});
		expect(renamed).toMatchObject({
			baseAssetCode: null,
			baseAssetUnits: null,
			decimals: 6,
			name: "Renamed",
		});
		await expect(convertAssetAmount("10", "TSTUSD", "USD", date)).rejects.toThrow();
		const restored = await updateCryptoAsset("TSTUSD", {
			baseAssetCode: "USDC",
			baseAssetUnits: null,
			decimals: 6,
			name: "Renamed",
			pegCurrency: null,
		});
		expect(restored.baseAssetCode).toBe("USDC");
		const events = await queryRaw(`SELECT 1 FROM "OutboxEvent" WHERE "eventType"='invalidate-all'`);
		expect(events).toHaveLength(2);
	});

	test("a reference conversion divides the base quote and changing it revalues the history", async () => {
		await createCryptoAsset({
			baseAssetCode: "USDC",
			baseAssetUnits: "100000",
			code: "BIGX",
			decimals: 18,
			name: "Big X",
			pegCurrency: null,
		});
		await queryRaw(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('big-quote','BIGX','USD',$1::date,0.5,$1::timestamp,'coinbase:USDC')`,
			[date],
		);
		expect((await getAssetQuote(date, "BIGX", "USD")).price).toBe("0.000005000000000000");
		expect(await convertAssetAmount("100000", "BIGX", "USD", date)).toBe("0.50");
		const events = async () =>
			(await queryRaw(`SELECT 1 FROM "OutboxEvent" WHERE "eventType"='invalidate-all'`)).length;
		const before = await events();
		const updated = await updateCryptoAsset("BIGX", {
			baseAssetCode: "USDC",
			baseAssetUnits: "1000",
			decimals: 18,
			name: "Big X",
			pegCurrency: null,
		});
		expect(updated.baseAssetUnits).toBe("1000");
		expect(await events()).toBe(before + 1);
		expect(await convertAssetAmount("100000", "BIGX", "USD", date)).toBe("50.00");
	});

	test("a catalog asset nobody used yet can be edited", async () => {
		const edited = await updateCryptoAsset("BTC", {
			baseAssetCode: null,
			baseAssetUnits: null,
			decimals: 8,
			name: "Bitcoin BTC",
			pegCurrency: null,
		});
		expect(edited).toMatchObject({ code: "BTC", decimals: 8, name: "Bitcoin BTC" });
	});

	test("editing a market-quoted asset keeps the provider the admin form does not offer", async () => {
		await queryRaw(
			`INSERT INTO "Asset" ("code","kind","name","decimals","quoteProvider") VALUES ('MKTX','CRYPTO','Market X',18,'defillama:market-x') ON CONFLICT ("code") DO NOTHING`,
		);
		const edited = await updateCryptoAsset("MKTX", {
			baseAssetCode: null,
			baseAssetUnits: null,
			decimals: 18,
			name: "Market X Renamed",
			pegCurrency: null,
		});
		expect(edited).toMatchObject({
			code: "MKTX",
			marketQuote: true,
			name: "Market X Renamed",
			pegCurrency: null,
		});
		const [row] = await queryRaw<{ quoteProvider: string | null }>(
			`SELECT "quoteProvider" FROM "Asset" WHERE "code"='MKTX'`,
		);
		expect(row?.quoteProvider).toBe("defillama:market-x");
		await expect(
			updateCryptoAsset("MKTX", {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 18,
				name: "Market X Renamed",
				pegCurrency: "USD",
			}),
		).rejects.toThrow("já tem cotação de mercado");
	});

	test("rejects invalid references, chains, duplicates and fiat codes", async () => {
		const create = (code: string, baseAssetCode: string | null, baseAssetUnits: string | null = null) =>
			createCryptoAsset({
				baseAssetCode,
				baseAssetUnits,
				code,
				decimals: 6,
				name: "Any",
				pegCurrency: null,
			});
		await expect(create("SELFX", "SELFX")).rejects.toThrow("dela mesma");
		expect((await create("CHAINX", "TSTUSD")).baseAssetCode).toBe("TSTUSD");
		await expect(create("LOSTX", "NOPEX")).rejects.toThrow("não encontrada");
		await expect(create("FIATX", "BRL")).rejects.toThrow("não encontrada");
		await expect(create("EUR", null)).rejects.toThrow("fiduciária");
		await expect(create("TSTUSD", null)).rejects.toThrow("já cadastrada");
		await expect(create("ETH", null)).rejects.toThrow("já cadastrada");
		await expect(create("UNITX", "USDC", "0")).rejects.toThrow("maior que zero");
		await expect(create("UNITX", "USDC", "0.000")).rejects.toThrow("maior que zero");
		await expect(create("UNITX", null, "100000")).rejects.toThrow("só vale para uma referência");
		expect((await create("UNITX", "USDC", "100000")).baseAssetUnits).toBe("100000");
		await expect(
			updateCryptoAsset("USDC", {
				baseAssetCode: "CHAINX",
				baseAssetUnits: null,
				decimals: 6,
				name: "USDC",
				pegCurrency: null,
			}),
		).rejects.toThrow("cria um ciclo");
		await expect(
			updateCryptoAsset("NOPEX", {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 6,
				name: "Any",
				pegCurrency: null,
			}),
		).rejects.toThrow("não encontrada");
	});

	test("a pegged asset follows its fiat currency and a manual quote corrects only its date", async () => {
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "PEGUSD",
			decimals: 6,
			name: "Pegged",
			pegCurrency: "usd",
		});
		expect(await convertAssetAmount("10", "PEGUSD", "USD", date)).toBe("10.00");
		await saveCryptoAssetQuote("PEGUSD", date, { price: "1.01", quoteCurrency: "USD" });
		await saveCryptoAssetQuote("PEGUSD", date, { price: "1.08", quoteCurrency: "USD" });
		expect(await listCryptoAssetQuotes("PEGUSD")).toEqual([
			{ date, price: "1.08", quoteCurrency: "USD" },
		]);
		expect(await convertAssetAmount("10", "PEGUSD", "USD", date)).toBe("10.80");
		expect(await convertAssetAmount("10", "PEGUSD", "USD", "2026-01-03")).toBe("10.00");
		await deleteCryptoAssetQuote("PEGUSD", date);
		expect(await convertAssetAmount("10", "PEGUSD", "USD", date)).toBe("10.00");
	});

	test("without a peg the latest manual quote up to the date applies, in any fiat currency", async () => {
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "MANUALX",
			decimals: 6,
			name: "Manual",
			pegCurrency: null,
		});
		await expect(convertAssetAmount("10", "MANUALX", "USD", date)).rejects.toThrow();
		await saveCryptoAssetQuote("MANUALX", date, { price: "2", quoteCurrency: "USD" });
		await expect(convertAssetAmount("10", "MANUALX", "USD", "2026-01-01")).rejects.toThrow();
		expect(await convertAssetAmount("10", "MANUALX", "USD", "2026-01-05")).toBe("20.00");
		await queryRaw(
			`INSERT INTO "CurrencyRateSnapshot" ("date","baseCurrency","rates") VALUES ('2026-01-06','BRL','{"BRL":1,"USD":0.2}'),('2026-01-06','USD','{"USD":1,"BRL":5}')`,
		);
		await saveCryptoAssetQuote("MANUALX", "2026-01-06", { price: "5.4", quoteCurrency: "BRL" });
		expect(await convertAssetAmount("10", "MANUALX", "BRL", "2026-01-06")).toBe("54.00");
		await createCryptoAsset({
			baseAssetCode: "MANUALX",
			baseAssetUnits: null,
			code: "MANALIAS",
			decimals: 6,
			name: "Reference to manual",
			pegCurrency: null,
		});
		expect(await convertAssetAmount("10", "MANALIAS", "USD", date)).toBe("20.00");
		await createCryptoAsset({
			baseAssetCode: "MANUALX",
			baseAssetUnits: "100000",
			code: "MANBIG",
			decimals: 6,
			name: "Converted reference to manual",
			pegCurrency: null,
		});
		expect(await convertAssetAmount("100000", "MANBIG", "USD", date)).toBe("2.00");
	});

	test("rejects pegs and manual quotes where another source prices the asset", async () => {
		const quote = { price: "1", quoteCurrency: "USD" };
		await expect(
			updateCryptoAsset("BTC", {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 8,
				name: "Bitcoin",
				pegCurrency: "USD",
			}),
		).rejects.toThrow("cotação de mercado");
		await expect(
			updateCryptoAsset("TSTUSD", {
				baseAssetCode: "USDC",
				baseAssetUnits: null,
				decimals: 6,
				name: "Any",
				pegCurrency: "USD",
			}),
		).rejects.toThrow("sem paridade própria");
		await expect(
			updateCryptoAsset("PEGUSD", {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 6,
				name: "Any",
				pegCurrency: "ETH",
			}),
		).rejects.toThrow("fiduciária");
		await expect(saveCryptoAssetQuote("BTC", date, quote)).rejects.toThrow("não usa cotação manual");
		await expect(saveCryptoAssetQuote("TSTUSD", date, quote)).rejects.toThrow("não usa cotação manual");
		await expect(saveCryptoAssetQuote("PEGUSD", "2999-01-01", quote)).rejects.toThrow("futura");
		await expect(saveCryptoAssetQuote("PEGUSD", date, { ...quote, price: "0" })).rejects.toThrow(
			"maior que zero",
		);
		await expect(deleteCryptoAssetQuote("PEGUSD", date)).rejects.toThrow("não encontrada");
	});

	test("decimals can grow, even on catalog assets, but never shrink", async () => {
		const update = (code: string, decimals: number) =>
			updateCryptoAsset(code, {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals,
				name: "Any",
				pegCurrency: null,
			});
		await expect(update("BTC", 7)).rejects.toThrow("só podem aumentar");
		expect((await update("BTC", 12)).decimals).toBe(12);
		expect(currencyDigits("BTC")).toBe(12);
		await expect(update("BTC", 8)).rejects.toThrow("só podem aumentar");
	});
});

describe("network-scoped crypto asset quotes", () => {
	test("NXPC bridges from its Avalanche quote and NESO converts to NXPC on Henesys", async () => {
		await queryRaw(
			`INSERT INTO "Asset" ("code","kind","name","decimals","quoteProvider") VALUES ('NXPC','CRYPTO','Nexpace',18,'defillama:nexpace') ON CONFLICT ("code") DO NOTHING`,
		);
		await queryRaw(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('nxpc-quote','NXPC','USD',$1::date,0.05,$1::timestamp,'defillama:nexpace') ON CONFLICT DO NOTHING`,
			[date],
		);
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "NESO",
			decimals: 18,
			name: "NextMeso",
			pegCurrency: null,
		});
		await saveCryptoNetworkAssetQuote("NXPC", "henesys", {
			baseAssetCode: "NXPC",
			baseAssetUnits: null,
			baseNetworkId: "avalanche",
			pegCurrency: null,
		});
		const evm = await saveCryptoNetworkAssetQuote("NXPC", "evm", {
			baseAssetCode: "NXPC",
			baseAssetUnits: null,
			baseNetworkId: "avalanche",
			pegCurrency: null,
		});
		expect(evm).toEqual({
			assetCode: "NXPC",
			baseAssetCode: "NXPC",
			baseAssetUnits: null,
			baseNetworkId: "avalanche",
			networkId: "evm",
			networkName: "EVM",
			pegCurrency: null,
		});
		await saveCryptoNetworkAssetQuote("NESO", "henesys", {
			baseAssetCode: "NXPC",
			baseAssetUnits: "100000",
			baseNetworkId: null,
			pegCurrency: null,
		});
		// Each asset keeps its own snapshot of the market at the end of its reference chain.
		await queryRaw(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('neso-quote','NESO','USD',$1::date,0.05,$1::timestamp,'defillama:nexpace')`,
			[date],
		);
		expect((await listCryptoNetworkAssetQuotes("NXPC")).map(rule => rule.networkId)).toEqual([
			"evm",
			"henesys",
		]);
		expect((await getAssetQuote(date, "NXPC", "USD", "evm")).price).toBe("0.050000000000000000");
		expect((await getAssetQuote(date, "NXPC", "USD", "henesys")).price).toBe("0.050000000000000000");
		expect((await getAssetQuote(date, "NESO", "USD", "henesys")).price).toBe("0.000000500000000000");
		await expect(convertAssetAmount("100000", "NESO", "USD", date, { from: "henesys" })).resolves.toBe(
			"0.05",
		);
	});

	test("rejects invalid rules and every reference cycle across assets and networks", async () => {
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "pendingnet", {
				baseAssetCode: null,
				baseAssetUnits: null,
				baseNetworkId: null,
				pegCurrency: null,
			}),
		).rejects.toThrow("rede aprovada");
		await expect(
			saveCryptoNetworkAssetQuote("NOPEX", "henesys", {
				baseAssetCode: null,
				baseAssetUnits: null,
				baseNetworkId: null,
				pegCurrency: null,
			}),
		).rejects.toThrow("não encontrada");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "nonexistent", {
				baseAssetCode: null,
				baseAssetUnits: null,
				baseNetworkId: null,
				pegCurrency: null,
			}),
		).rejects.toThrow("Rede não encontrada");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "evm", {
				baseAssetCode: "NXPC",
				baseAssetUnits: null,
				baseNetworkId: "pendingnet",
				pegCurrency: null,
			}),
		).rejects.toThrow("rede aprovada");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "evm", {
				baseAssetCode: null,
				baseAssetUnits: "10",
				baseNetworkId: null,
				pegCurrency: null,
			}),
		).rejects.toThrow("só vale para uma referência");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "evm", {
				baseAssetCode: null,
				baseAssetUnits: null,
				baseNetworkId: "avalanche",
				pegCurrency: null,
			}),
		).rejects.toThrow("só vale para uma referência");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "henesys", {
				baseAssetCode: "NXPC",
				baseAssetUnits: null,
				baseNetworkId: "avalanche",
				pegCurrency: "USD",
			}),
		).rejects.toThrow("sem paridade própria");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "evm", {
				baseAssetCode: null,
				baseAssetUnits: null,
				baseNetworkId: null,
				pegCurrency: "ETH",
			}),
		).rejects.toThrow("fiduciária");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "henesys", {
				baseAssetCode: "NESO",
				baseAssetUnits: null,
				baseNetworkId: "henesys",
				pegCurrency: null,
			}),
		).rejects.toThrow("cria um ciclo");
		await expect(
			saveCryptoNetworkAssetQuote("NXPC", "avalanche", {
				baseAssetCode: "NXPC",
				baseAssetUnits: null,
				baseNetworkId: "henesys",
				pegCurrency: null,
			}),
		).rejects.toThrow("cria um ciclo");
	});

	test("an asset-level reference that closes a cycle with a network rule is rejected", async () => {
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "ALPHA",
			decimals: 6,
			name: "Alpha",
			pegCurrency: null,
		});
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "BETA",
			decimals: 6,
			name: "Beta",
			pegCurrency: null,
		});
		await saveCryptoNetworkAssetQuote("ALPHA", "evm", {
			baseAssetCode: "BETA",
			baseAssetUnits: null,
			baseNetworkId: null,
			pegCurrency: null,
		});
		await expect(
			updateCryptoAsset("BETA", {
				baseAssetCode: "ALPHA",
				baseAssetUnits: null,
				decimals: 6,
				name: "Beta",
				pegCurrency: null,
			}),
		).rejects.toThrow("cria um ciclo");
	});

	test("manual quotes belong to a network rule and reverting to the asset quote works", async () => {
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "MANNET",
			decimals: 6,
			name: "Manual network",
			pegCurrency: null,
		});
		await saveCryptoNetworkAssetQuote("MANNET", "henesys", {
			baseAssetCode: null,
			baseAssetUnits: null,
			baseNetworkId: null,
			pegCurrency: null,
		});
		await saveCryptoAssetQuote("MANNET", date, { price: "2", quoteCurrency: "USD" }, "henesys");
		expect(await listCryptoAssetQuotes("MANNET", "henesys")).toEqual([
			{ date, price: "2", quoteCurrency: "USD" },
		]);
		expect(await listCryptoAssetQuotes("MANNET")).toEqual([]);
		expect((await getAssetQuote(date, "MANNET", "USD", "henesys")).price).toBe("2.000000000000000000");
		await expect(getAssetQuote(date, "MANNET", "USD", "evm")).rejects.toThrow("indisponível");
		await saveCryptoAssetQuote("MANNET", date, { price: "3", quoteCurrency: "USD" });
		expect((await getAssetQuote(date, "MANNET", "USD", "evm")).price).toBe("3.000000000000000000");
		expect((await getAssetQuote(date, "MANNET", "USD", "henesys")).price).toBe("2.000000000000000000");
		await deleteCryptoNetworkAssetQuote("MANNET", "henesys");
		expect((await getAssetQuote(date, "MANNET", "USD", "henesys")).price).toBe("3.000000000000000000");
		expect(await listCryptoAssetQuotes("MANNET", "henesys")).toEqual([]);
		await saveCryptoNetworkAssetQuote("MANNET", "evm", {
			baseAssetCode: "NXPC",
			baseAssetUnits: null,
			baseNetworkId: "avalanche",
			pegCurrency: null,
		});
		await expect(
			saveCryptoAssetQuote("MANNET", date, { price: "4", quoteCurrency: "USD" }, "evm"),
		).rejects.toThrow("não usa cotação manual");
		await expect(
			saveCryptoAssetQuote("MANNET", date, { price: "4", quoteCurrency: "USD" }, "avalanche"),
		).rejects.toThrow("não tem regra nesta rede");
		await expect(deleteCryptoNetworkAssetQuote("MANNET", "avalanche")).rejects.toThrow("não encontrada");
	});

	test("a network parity can be corrected by a manual quote of that network only", async () => {
		await createCryptoAsset({
			baseAssetCode: null,
			baseAssetUnits: null,
			code: "PARNET",
			decimals: 6,
			name: "Parity network",
			pegCurrency: null,
		});
		await saveCryptoNetworkAssetQuote("PARNET", "henesys", {
			baseAssetCode: null,
			baseAssetUnits: null,
			baseNetworkId: null,
			pegCurrency: "USD",
		});
		expect((await getAssetQuote(date, "PARNET", "USD", "henesys")).price).toBe("1.000000000000000000");
		await saveCryptoAssetQuote("PARNET", date, { price: "1.05", quoteCurrency: "USD" }, "henesys");
		expect((await getAssetQuote(date, "PARNET", "USD", "henesys")).price).toBe("1.050000000000000000");
		expect((await getAssetQuote("2026-01-03", "PARNET", "USD", "henesys")).price).toBe(
			"1.000000000000000000",
		);
	});
});
