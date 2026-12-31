import type { AssetQuote } from "@zaimu/finance/asset-quote-provider";
import { queryRaw } from "~/shared/infra/sql";
import { fraction } from "../application/decimal-fraction";
import { getCurrencyRate } from "./currency-exchange";

export const MANUAL_QUOTE_PROVIDER = "manual";
const quoteScale = 10n ** 18n;

/**
 * Quote of an asset without a market provider, or of the asset it references for its price. A manual quote corrects a pegged
 * asset only on its own date; without a peg, the latest one up to the date applies. Never stored: administrators
 * can revise both.
 */
export async function administeredQuote(
	date: string,
	assetCode: string,
	quoteCurrency: string,
): Promise<AssetQuote | null> {
	const [source] = await queryRaw<{
		pegCurrency: string | null;
		price: string | null;
		quoteCurrency: string | null;
	}>(
		`SELECT source."pegCurrency",quote."price",quote."quoteCurrency"
		 FROM "Asset" asset
		 JOIN "Asset" source ON source."code"=COALESCE(asset."baseAssetCode",asset."code")
		 LEFT JOIN LATERAL (
			SELECT "price"::text AS "price","quoteCurrency" FROM "AssetQuoteSnapshot"
			WHERE "assetCode"=source."code" AND "provider"=$3 AND "date"<=$2::date
			AND (source."pegCurrency" IS NULL OR "date"=$2::date)
			ORDER BY "date" DESC LIMIT 1
		 ) quote ON true
		 WHERE asset."code"=$1 AND asset."kind"='CRYPTO'`,
		[assetCode, date, MANUAL_QUOTE_PROVIDER],
	);
	const currency = source?.quoteCurrency ?? source?.pegCurrency;
	if (!currency) return null;
	const price = fraction(source.price ?? "1");
	const rate = fraction(String(await getCurrencyRate(date, currency, quoteCurrency)));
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
