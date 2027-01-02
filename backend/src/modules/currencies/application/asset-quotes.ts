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

/**
 * How one unit of an asset is priced on a network. A reference points to another (asset, network) pair, so the
 * quote of a chain of references resolves to a market, parity or manual source at its end.
 */
export type AssetQuoteStep =
	| { kind: "market"; provider: string }
	| {
			kind: "reference";
			assetCode: string;
			/** Null means the same network (or the global asset quote when resolving without a network). */
			networkId: string | null;
			/** Units of this asset one unit of the referenced asset is worth; null means 1. */
			units: string | null;
	  }
	| { kind: "parity"; currency: string; networkId: string | null }
	| { kind: "manual"; networkId: string | null };

export type AdministeredQuoteStep = Extract<AssetQuoteStep, { kind: "parity" | "manual" }>;

/** Guards against an unvalidated reference cycle or an unbounded chain in stored data. */
export const MAX_REFERENCE_DEPTH = 16;

/**
 * Price of one unit of a referenced asset: the reference quote divided by how many units one reference unit is worth.
 * Rounded once to 18 decimal places (half away from zero), the precision quote snapshots store.
 */
export function divideQuote(quote: AssetQuote, units: string): AssetQuote {
	return divideQuoteBy(quote, [units]);
}

/** Divides once by the exact product of every conversion factor of a reference chain. */
export function divideQuoteBy(quote: AssetQuote, units: readonly string[]): AssetQuote {
	const price = fraction(quote.price);
	const scale = 10n ** 18n;
	let numerator = price.units * scale;
	let denominator = price.scale;
	for (const factor of units) {
		const divisor = fraction(factor);
		numerator *= divisor.scale;
		denominator *= divisor.units;
	}
	const rounded = numerator / denominator + ((numerator % denominator) * 2n >= denominator ? 1n : 0n);
	if (rounded <= 0n) throw new CurrencyRateUnavailableError(quote.date, quote.assetCode);
	const text = rounded.toString().padStart(19, "0");
	return { ...quote, price: `${text.slice(0, -18)}.${text.slice(-18)}` };
}

/** Provider identities are explicit mappings, never inferred from a ticker or stablecoin name. */
export function createAssetQuoteService({
	administered,
	store,
	resolve,
	provider,
}: {
	/** Quote of a terminal parity or manual rule, scoped to its network when the rule belongs to one. */
	administered?(
		date: string,
		assetCode: string,
		quoteCurrency: string,
		step: AdministeredQuoteStep,
	): Promise<AssetQuote | null>;
	store: AssetQuoteStore;
	/** Effective price rule of the asset on the network; null when the asset is unknown. */
	resolve(assetCode: string, networkId: string | null): Promise<AssetQuoteStep | null>;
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
		const requestedAsset = assetInput.trim().toUpperCase();
		const quoteCurrency = currencyInput.trim().toUpperCase();
		if (!/^[A-Z0-9]{2,12}$/.test(requestedAsset) || !/^[A-Z]{3}$/.test(quoteCurrency))
			throw new RangeError("Ativo ou moeda inválidos");
		const key = `${date}:${requestedAsset}:${quoteCurrency}:${networkId ?? ""}`;
		const existing = pending.get(key);
		if (existing) return existing;
		const operation = (async () => {
			const visited = new Set<string>();
			let assetCode = requestedAsset;
			let currentNetwork = networkId;
			const factors: string[] = [];
			for (let depth = 0; depth < MAX_REFERENCE_DEPTH; depth++) {
				const node = `${assetCode}:${currentNetwork ?? ""}`;
				if (visited.has(node)) throw new CurrencyRateUnavailableError(date, requestedAsset);
				visited.add(node);
				const step = await resolve(assetCode, currentNetwork);
				if (!step) throw new CurrencyRateUnavailableError(date, requestedAsset);
				if (step.kind === "reference") {
					if (step.units && step.units !== "1") factors.push(step.units);
					assetCode = step.assetCode;
					currentNetwork = step.networkId;
					continue;
				}
				let quote: AssetQuote;
				if (step.kind === "market") {
					const stored = await store.find(date, requestedAsset, quoteCurrency, step.provider);
					if (stored) quote = stored;
					else {
						const adapter = provider(step.provider);
						if (!adapter) throw new CurrencyRateUnavailableError(date, requestedAsset);
						const quotes = await adapter.client.fetchQuotes(
							date,
							[adapter.assetId],
							quoteCurrency,
						);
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
							throw new CurrencyRateUnavailableError(date, requestedAsset);
						// The snapshot keeps the reference price; the conversion applies when it is read.
						quote = await store.save({ ...fetched, assetCode: requestedAsset }, step.provider);
					}
				} else {
					const administeredQuote = await administered?.(date, assetCode, quoteCurrency, step);
					if (!administeredQuote) throw new CurrencyRateUnavailableError(date, requestedAsset);
					quote = administeredQuote;
				}
				const priced = factors.length ? divideQuoteBy(quote, factors) : quote;
				return priced.assetCode === requestedAsset
					? priced
					: { ...priced, assetCode: requestedAsset };
			}
			throw new CurrencyRateUnavailableError(date, requestedAsset);
		})().finally(() => pending.delete(key));
		pending.set(key, operation);
		return operation;
	};
}
