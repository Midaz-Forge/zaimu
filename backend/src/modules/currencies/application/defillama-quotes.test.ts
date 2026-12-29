import { expect, test } from "bun:test";
import { createDefiLlamaAssetQuoteProvider } from "./defillama-quotes";

const midnight = Date.parse("2026-12-20T00:00:00Z") / 1000;
const provider = (coins: unknown, urls: string[] = []) =>
	createDefiLlamaAssetQuoteProvider({
		request: (async (url: string) => {
			urls.push(url);
			return Response.json({ coins });
		}) as unknown as typeof fetch,
	});

test("quotes several coins of a day in one request, dated at its UTC midnight", async () => {
	const urls: string[] = [];
	const quotes = await provider(
		{
			"coingecko:a": { price: 0.999684499937954, timestamp: midnight - 179 },
			"coingecko:b": { price: 1.5e-9, timestamp: midnight },
		},
		urls,
	).fetchQuotes("2026-12-20", ["a", "b"], "USD");
	expect(quotes.map(quote => quote.price)).toEqual(["0.999684499937954", "0.0000000015"]);
	expect(quotes[0]).toMatchObject({ date: "2026-12-20", sourceTime: "2026-12-20T00:00:00.000Z" });
	expect(urls).toEqual([
		`https://coins.llama.fi/prices/historical/${midnight}/coingecko:a,coingecko:b?searchWidth=12h`,
	]);
});

test("a missing coin or a price of another day is unavailable, never replaced", async () => {
	await expect(provider({}).fetchQuotes("2026-12-20", ["a"], "USD")).rejects.toThrow("indisponível");
	await expect(
		provider({ "coingecko:a": { price: 1, timestamp: midnight + 86_400 } }).fetchQuotes(
			"2026-12-20",
			["a"],
			"USD",
		),
	).rejects.toThrow("indisponível");
});
