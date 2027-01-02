import type { AssetQuote } from "@zaimu/finance/asset-quote-provider";
import { queryRaw } from "~/shared/infra/sql";
import { fraction } from "../application/decimal-fraction";
import { getCurrencyRate } from "./currency-exchange";

export const MANUAL_QUOTE_PROVIDER = "manual";
const quoteScale = 10n ** 18n;

interface StoredQuote extends Record<string, unknown> {
	price: string;
	quoteCurrency: string;
}

/** Converts an exact decimal price from its stored fiat currency to the requested one, rounding once. */
async function convertPrice(
	date: string,
	assetCode: string,
	priceText: string,
	quoteCurrency: string,
	priceCurrency: string,
): Promise<AssetQuote | null> {
	const price = fraction(priceText);
	const rate =
		priceCurrency === quoteCurrency
			? { scale: 1n, units: 1n }
			: fraction(String(await getCurrencyRate(date, priceCurrency, quoteCurrency)));
	const numerator = price.units * rate.units * quoteScale;
	const denominator = price.scale * rate.scale;
	const units = numerator / denominator + ((numerator % denominator) * 2n >= denominator ? 1n : 0n);
	if (units <= 0n) return null;
	const text = units.toString().padStart(19, "0");
	return {
		assetCode,
		date,
		price: `${text.slice(0, -18)}.${text.slice(-18)}`,
		quoteCurrency,
		sourceTime: `${date}T00:00:00.000Z`,
	};
}

async function globalQuote(date: string, assetCode: string, exactDate: boolean): Promise<StoredQuote | null> {
	const [quote] = await queryRaw<StoredQuote>(
		`SELECT "price"::text AS "price","quoteCurrency" FROM "AssetQuoteSnapshot"
		 WHERE "assetCode"=$1 AND "provider"=$3 AND ($4::boolean IS FALSE OR "date"=$2::date)
		 AND "date"<=$2::date
		 ORDER BY "date" DESC LIMIT 1`,
		[assetCode, date, MANUAL_QUOTE_PROVIDER, exactDate],
	);
	return quote ?? null;
}

async function networkQuote(
	date: string,
	assetCode: string,
	networkId: string,
	exactDate: boolean,
): Promise<StoredQuote | null> {
	const [quote] = await queryRaw<StoredQuote>(
		`SELECT "price"::text AS "price","quoteCurrency" FROM "CryptoNetworkAssetManualQuote"
		 WHERE "networkId"=$3 AND "assetCode"=$1 AND ($4::boolean IS FALSE OR "date"=$2::date)
		 AND "date"<=$2::date
		 ORDER BY "date" DESC LIMIT 1`,
		[assetCode, date, networkId, exactDate],
	);
	return quote ?? null;
}

function storedQuote(
	date: string,
	assetCode: string,
	networkId: string | null,
	exactDate: boolean,
): Promise<StoredQuote | null> {
	return networkId
		? networkQuote(date, assetCode, networkId, exactDate)
		: globalQuote(date, assetCode, exactDate);
}

/**
 * Latest manual quote up to the date in the rule's scope (the network's own quotes, or the asset's global ones).
 * Never stored: administrators revise them at any time.
 */
export async function manualAssetQuote(
	date: string,
	assetCode: string,
	quoteCurrency: string,
	networkId: string | null,
): Promise<AssetQuote | null> {
	const quote = await storedQuote(date, assetCode, networkId, false);
	if (!quote) return null;
	return convertPrice(date, assetCode, quote.price, quoteCurrency, quote.quoteCurrency);
}

/**
 * Parity of one unit with a fiat currency, or the manual quote informing that exact date. The manual correction
 * belongs to the same scope as the parity: a network's parity is corrected by that network's manual quote.
 */
export async function parityAssetQuote(
	date: string,
	assetCode: string,
	pegCurrency: string,
	quoteCurrency: string,
	networkId: string | null,
): Promise<AssetQuote | null> {
	const correction = await storedQuote(date, assetCode, networkId, true);
	return convertPrice(
		date,
		assetCode,
		correction?.price ?? "1",
		quoteCurrency,
		correction?.quoteCurrency ?? pegCurrency,
	);
}
