import type { AssetQuote, AssetQuoteProvider } from "@zaimu/finance/asset-quote-provider";
import { currencyRateDate, CurrencyRateUnavailableError } from "./currency-exchange";
import { fraction } from "./decimal-fraction";

export interface AssetQuoteStore {
	find(
		date: string,
		assetCode: string,
		quoteCurrency: string,
		provider: string,
	): Promise<AssetQuote | null>;
	save(quote: AssetQuote, provider: string): Promise<AssetQuote>;
}

/** Units of the price-referenced asset that equal one unit of its reference; null means the same price. */
export interface AssetIdentity {
	provider: string | null;
	units: string | null;
}

/**
 * Price of one unit of a referenced asset: the reference quote divided by how many units one reference unit is worth.
 * Rounded once to 18 decimal places (half away from zero), the precision quote snapshots store.
 */
export function divideQuote(quote: AssetQuote, units: string): AssetQuote {
	const price = fraction(quote.price);
	const divisor = fraction(units);
	const scale = 10n ** 18n;
	const numerator = price.units * divisor.scale * scale;
	const denominator = price.scale * divisor.units;
	const rounded = numerator / denominator + ((numerator % denominator) * 2n >= denominator ? 1n : 0n);
	if (rounded <= 0n) throw new CurrencyRateUnavailableError(quote.date, quote.assetCode);
	const text = rounded.toString().padStart(19, "0");
	return { ...quote, price: `${text.slice(0, -18)}.${text.slice(-18)}` };
}

/** Provider identities are explicit mappings, never inferred from a ticker or stablecoin name. */
export function createAssetQuoteService({
	administered,
	store,
	identity,
	provider,
}: {
	/** Pegged or manual quote of an asset without a provider identity. */
	administered?(date: string, assetCode: string, quoteCurrency: string): Promise<AssetQuote | null>;
	store: AssetQuoteStore;
	/** A network only changes the identity of assets whose version there has its own market. */
	identity(assetCode: string, networkId: string | null): Promise<AssetIdentity | null>;
	provider(identity: string): { client: AssetQuoteProvider; assetId: string } | null;
}) {
	const pending = new Map<string, Promise<AssetQuote>>();
	return function getQuote(
		dateInput: string | Date,
		assetInput: string,
		currencyInput: string,
		networkId: string | null = null,
	): Promise<AssetQuote> {
		const date = currencyRateDate(dateInput);
		const assetCode = assetInput.trim().toUpperCase();
		const quoteCurrency = currencyInput.trim().toUpperCase();
		if (!/^[A-Z0-9]{2,12}$/.test(assetCode) || !/^[A-Z]{3}$/.test(quoteCurrency))
			throw new RangeError("Ativo ou moeda inválidos");
		const key = `${date}:${assetCode}:${quoteCurrency}:${networkId ?? ""}`;
		const existing = pending.get(key);
		if (existing) return existing;
		const operation = (async () => {
			const known = await identity(assetCode, networkId);
			const mapping = known?.provider ?? null;
			let quote: AssetQuote;
			if (!mapping) {
				const administeredQuote = await administered?.(date, assetCode, quoteCurrency);
				if (!administeredQuote) throw new CurrencyRateUnavailableError(date, assetCode);
				quote = administeredQuote;
			} else {
				const stored = await store.find(date, assetCode, quoteCurrency, mapping);
				if (stored) quote = stored;
				else {
					const adapter = provider(mapping);
					if (!adapter) throw new CurrencyRateUnavailableError(date, assetCode);
					const quotes = await adapter.client.fetchQuotes(date, [adapter.assetId], quoteCurrency);
					const fetched = quotes[0];
					if (
						quotes.length !== 1 ||
						!fetched ||
						fetched.assetCode !== adapter.assetId ||
						fetched.quoteCurrency !== quoteCurrency ||
						fetched.date !== date ||
						new Date(fetched.sourceTime).toISOString().slice(0, 10) !== date ||
						!/^\d+(?:\.\d{1,18})?$/.test(fetched.price) ||
						!/[1-9]/.test(fetched.price)
					)
						throw new CurrencyRateUnavailableError(date, assetCode);
					// The snapshot keeps the reference price; the conversion applies when it is read.
					quote = await store.save({ ...fetched, assetCode }, mapping);
				}
			}
			const units = known?.units;
			return units && units !== "1" ? divideQuote(quote, units) : quote;
		})().finally(() => pending.delete(key));
		pending.set(key, operation);
		return operation;
	};
}
