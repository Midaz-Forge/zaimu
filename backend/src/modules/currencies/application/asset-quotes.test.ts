import { describe, expect, test } from "bun:test";
import { createAssetQuoteService, divideQuote } from "./asset-quotes";

describe("asset quote snapshots", () => {
	test("deduplicates exact historical requests and persists decimal text", async () => {
		let calls = 0;
		const quote = {
			assetCode: "BTC",
			date: "2026-10-01",
			price: "100000.123456789123456789",
			quoteCurrency: "USD",
			sourceTime: "2026-10-01T00:00:00Z",
		};
		const get = createAssetQuoteService({
			identity: async () => ({ provider: "brapi:BTC", units: null }),
			provider: () => ({
				assetId: "BTC",
				client: {
					async fetchQuotes() {
						calls++;
						return [quote];
					},
				},
			}),
			store: { find: async () => null, save: async value => value },
		});
		const [first, second] = await Promise.all([
			get(quote.date, "BTC", "USD"),
			get(quote.date, "BTC", "USD"),
		]);
		expect(first.price).toBe(quote.price);
		expect(second).toEqual(first);
		expect(calls).toBe(1);
	});
	test("never substitutes a current quote for missing historical data", async () => {
		let saved = false;
		const get = createAssetQuoteService({
			identity: async () => ({ provider: "brapi:BTC", units: null }),
			provider: () => ({
				assetId: "BTC",
				client: {
					async fetchQuotes() {
						return [
							{
								assetCode: "BTC",
								date: "2026-11-05",
								price: "1",
								quoteCurrency: "USD",
								sourceTime: "2026-11-05T00:00:00Z",
							},
						];
					},
				},
			}),
			store: {
				find: async () => null,
				save: async value => {
					saved = true;
					return value;
				},
			},
		});
		await expect(get("2026-10-01", "BTC", "USD")).rejects.toThrow("indisponível");
		expect(saved).toBe(false);
	});
	test("does not infer a provider mapping from a ticker", async () => {
		const get = createAssetQuoteService({
			identity: async () => null,
			provider: () => {
				throw new Error("must not fetch");
			},
			store: { find: async () => null, save: async value => value },
		});
		await expect(get("2026-10-01", "MUSD", "USD")).rejects.toThrow("indisponível");
	});
});

describe("price reference conversion", () => {
	const quote = {
		assetCode: "NESO",
		date: "2026-10-01",
		price: "0.05",
		quoteCurrency: "USD",
		sourceTime: "2026-10-01T00:00:00Z",
	};

	test("100000 NESO worth 1 NXPC divide the base quote on read, keeping the snapshot as the base price", async () => {
		const saved: string[] = [];
		const get = createAssetQuoteService({
			identity: async () => ({ provider: "defillama:nexpace", units: "100000" }),
			provider: () => ({
				assetId: "nexpace",
				client: {
					async fetchQuotes() {
						return [{ ...quote, assetCode: "nexpace", price: "0.05" }];
					},
				},
			}),
			store: {
				find: async () => null,
				save: async value => {
					saved.push(value.price);
					return value;
				},
			},
		});
		expect((await get(quote.date, "NESO", "USD")).price).toBe("0.000000500000000000");
		expect(saved).toEqual(["0.05"]);
	});

	test("conversion applies to administered quotes as well", async () => {
		const get = createAssetQuoteService({
			administered: async () => ({ ...quote, assetCode: "MANY", price: "2" }),
			identity: async () => ({ provider: null, units: "100000" }),
			provider: () => {
				throw new Error("must not fetch");
			},
			store: { find: async () => null, save: async value => value },
		});
		expect((await get(quote.date, "MANY", "USD")).price).toBe("0.000020000000000000");
	});

	test("rounds the exact quotient once and refuses a conversion that rounds to zero", () => {
		expect(divideQuote({ ...quote, assetCode: "THIRD", price: "1" }, "3").price).toBe(
			"0.333333333333333333",
		);
		expect(divideQuote({ ...quote, assetCode: "THIRD", price: "2" }, "3").price).toBe(
			"0.666666666666666667",
		);
		expect(() =>
			divideQuote({ ...quote, assetCode: "TINY", price: "0.000000000000000001" }, "3"),
		).toThrow("indisponível");
	});
});
