import { t } from "elysia";

export const CryptoAssetCode = t.String({ pattern: "^[A-Za-z0-9]{2,12}$" });

const FiatCode = t.String({ pattern: "^[A-Za-z]{3}$" });

/** Positive decimal text: units of the asset one unit of its base is worth. */
const Units = t.Nullable(t.String({ pattern: "^[0-9]{1,18}(\\.[0-9]{1,18})?$" }));

export const UpdateCryptoAssetBody = t.Object({
	/** Crypto asset whose quote prices this one; null means the quote does not come from a price reference. */
	baseAssetCode: t.Nullable(CryptoAssetCode),
	/** Units of this asset one unit of the referenced asset is worth; null means 1. Only for price references. */
	baseAssetUnits: Units,
	/** Never below the current value on updates: recorded amounts may use every digit. */
	decimals: t.Integer({ maximum: 18, minimum: 0 }),
	name: t.String({ maxLength: 100, minLength: 1 }),
	/** Fiat currency one unit is worth; null leaves the asset to its manual quotes. */
	pegCurrency: t.Nullable(FiatCode),
});
export type UpdateCryptoAssetBody = typeof UpdateCryptoAssetBody.static;

export const CreateCryptoAssetBody = t.Object({
	...UpdateCryptoAssetBody.properties,
	code: CryptoAssetCode,
});
export type CreateCryptoAssetBody = typeof CreateCryptoAssetBody.static;

export const CryptoAssetReturn = t.Object({
	baseAssetCode: t.Nullable(t.String()),
	baseAssetUnits: t.Nullable(t.String()),
	code: t.String(),
	decimals: t.Integer(),
	/** Quoted by a market provider: it takes neither a peg nor manual quotes. */
	marketQuote: t.Boolean(),
	name: t.String(),
	pegCurrency: t.Nullable(t.String()),
});
export type CryptoAssetReturn = typeof CryptoAssetReturn.static;

export const CryptoAssetQuoteDate = t.String({ format: "date" });
export const CryptoAssetQuoteBody = t.Object({
	price: t.String({ pattern: "^[0-9]{1,18}(\\.[0-9]{1,18})?$" }),
	quoteCurrency: FiatCode,
});
export type CryptoAssetQuoteBody = typeof CryptoAssetQuoteBody.static;

export const CryptoAssetQuoteReturn = t.Object({
	date: t.String(),
	price: t.String(),
	quoteCurrency: t.String(),
});
export type CryptoAssetQuoteReturn = typeof CryptoAssetQuoteReturn.static;
