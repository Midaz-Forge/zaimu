import { describe, expect, test } from "bun:test";
import { type AssetQuoteStep, createAssetQuoteService, divideQuote } from "./asset-quotes";

const baseQuote = {
	assetCode: "BTC",
	date: "2026-10-01",
	price: "100000.123456789123456789",
	quoteCurrency: "USD",
	sourceTime: "2026-10-01T00:00:00Z",
};
const noStore = { find: async () => null, save: async (value: object) => value };

describe("asset quote snapshots", () => {
	test("deduplicates exact historical requests and persists decimal text", async () => {
		let calls = 0;
		const get = createAssetQuoteService({
			provider: () => ({
				assetId: "BTC",
				client: {
					async fetchQuotes() {
						calls++;
						return [baseQuote];
					},
				},
			}),
			resolve: async () => ({ kind: "market", provider: "brapi:BTC" }),
			store: noStore as never,
		});
		const [first, second] = await Promise.all([
			get(baseQuote.date, "BTC", "USD"),
			get(baseQuote.date, "BTC", "USD"),
		]);
		expect(first.price).toBe(baseQuote.price);
		expect(second).toEqual(first);
		expect(calls).toBe(1);
	});
	test("never substitutes a current quote for missing historical data", async () => {
		let saved = false;
		const get = createAssetQuoteService({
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
			resolve: async () => ({ kind: "market", provider: "brapi:BTC" }),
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
			provider: () => {
				throw new Error("must not fetch");
			},
			resolve: async () => null,
			store: noStore as never,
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
		const steps: Record<string, AssetQuoteStep> = {
			NESO: { assetCode: "NXPC", kind: "reference", networkId: "henesys", units: "100000" },
			NXPC: { kind: "market", provider: "defillama:nexpace" },
		};
		const get = createAssetQuoteService({
			provider: () => ({
				assetId: "nexpace",
				client: {
					async fetchQuotes() {
						return [{ ...quote, assetCode: "nexpace", price: "0.05" }];
					},
				},
			}),
			resolve: async assetCode => steps[assetCode] ?? null,
			store: {
				find: async () => null,
				save: async value => {
					saved.push(value.price);
					return value;
				},
			},
		});
		expect((await get(quote.date, "NESO", "USD", "henesys")).price).toBe("0.000000500000000000");
		expect(saved).toEqual(["0.05"]);
	});

	test("conversion applies to administered quotes as well", async () => {
		const get = createAssetQuoteService({
			administered: async (_date, assetCode) => ({ ...quote, assetCode, price: "2" }),
			provider: () => {
				throw new Error("must not fetch");
			},
			resolve: async assetCode =>
				assetCode === "MANY"
					? { assetCode: "BASE", kind: "reference", networkId: null, units: "100000" }
					: { kind: "manual", networkId: null },
			store: noStore as never,
		});
		expect((await get(quote.date, "MANY", "USD")).price).toBe("0.000020000000000000");
	});

	test("a chain across networks resolves to the final market and divides by every conversion", async () => {
		const get = createAssetQuoteService({
			provider: () => ({
				assetId: "nexpace",
				client: {
					async fetchQuotes() {
						return [{ ...quote, assetCode: "nexpace", price: "0.05" }];
					},
				},
			}),
			resolve: async (assetCode, networkId) => {
				if (assetCode === "NESO" && networkId === "henesys")
					return { assetCode: "NXPC", kind: "reference", networkId: "henesys", units: "100000" };
				if (assetCode === "NXPC" && networkId === "henesys")
					return { assetCode: "NXPC", kind: "reference", networkId: "avalanche", units: null };
				if (assetCode === "NXPC" && networkId === "avalanche")
					return { kind: "market", provider: "defillama:nexpace" };
				throw new Error(`unexpected ${assetCode}:${networkId}`);
			},
			store: noStore as never,
		});
		expect((await get(quote.date, "NESO", "USD", "henesys")).price).toBe("0.000000500000000000");
	});

	test("a reference cycle is unavailable instead of looping", async () => {
		const get = createAssetQuoteService({
			provider: () => null,
			resolve: async assetCode =>
				assetCode === "AA"
					? { assetCode: "BB", kind: "reference", networkId: null, units: null }
					: { assetCode: "AA", kind: "reference", networkId: null, units: null },
			store: noStore as never,
		});
		await expect(get(quote.date, "AA", "USD")).rejects.toThrow("indisponível");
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
