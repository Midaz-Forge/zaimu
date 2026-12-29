import { isCryptoAsset } from "@zaimu/finance/money";
import { businessNow } from "@zaimu/finance/time-zone";
import { MANUAL_QUOTE_PROVIDER } from "~/modules/currencies/infra/administered-quotes";
import { HttpException } from "~/shared/errors";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type { CryptoAssetQuoteBody, CryptoAssetQuoteReturn } from "../infra/dto/crypto-asset";

const columns = `to_char("date",'YYYY-MM-DD') AS "date",trim_scale("price")::text AS "price","quoteCurrency"`;

export function listCryptoAssetQuotes(code: string) {
	return queryRaw<CryptoAssetQuoteReturn>(
		`SELECT ${columns} FROM "AssetQuoteSnapshot" WHERE "assetCode"=$1 AND "provider"=$2 ORDER BY "date" DESC`,
		[code.toUpperCase(), MANUAL_QUOTE_PROVIDER],
	);
}

const deleteQuote = (code: string, date: string) =>
	queryRaw(
		`DELETE FROM "AssetQuoteSnapshot" WHERE "assetCode"=$1 AND "provider"=$2 AND "date"=$3::date RETURNING "id"`,
		[code, MANUAL_QUOTE_PROVIDER, date],
	);

/** One manual quote per date, whatever its currency: saving a date again replaces it. */
export async function saveCryptoAssetQuote(codeInput: string, date: string, body: CryptoAssetQuoteBody) {
	const code = codeInput.toUpperCase();
	const quoteCurrency = body.quoteCurrency.toUpperCase();
	if (date > businessNow().toISOString().slice(0, 10))
		throw new HttpException("A data da cotação não pode ser futura", 400);
	if (!/[1-9]/.test(body.price)) throw new HttpException("Informe uma cotação maior que zero", 400);
	if (isCryptoAsset(quoteCurrency))
		throw new HttpException("A cotação deve ser em uma moeda fiduciária", 400);
	return withRawTransaction(async () => {
		const [asset] = await queryRaw<{ baseAssetCode: string | null; quoteProvider: string | null }>(
			`SELECT "baseAssetCode","quoteProvider" FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO' FOR UPDATE`,
			[code],
		);
		if (!asset) throw new HttpException("Criptomoeda não encontrada", 404);
		if (asset.baseAssetCode || asset.quoteProvider)
			throw new HttpException("Esta criptomoeda não usa cotação manual", 400);
		await deleteQuote(code, date);
		const [quote] = await queryRaw<CryptoAssetQuoteReturn>(
			`INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ($1,$2,$3,$4::date,$5::numeric,$4::timestamp,$6) RETURNING ${columns}`,
			[crypto.randomUUID(), code, quoteCurrency, date, body.price, MANUAL_QUOTE_PROVIDER],
		);
		await appendGlobalCacheInvalidation(`asset-quote:${code}`);
		return quote!;
	});
}

export async function deleteCryptoAssetQuote(codeInput: string, date: string) {
	const code = codeInput.toUpperCase();
	return withRawTransaction(async () => {
		if (!(await deleteQuote(code, date)).length) throw new HttpException("Cotação não encontrada", 404);
		await appendGlobalCacheInvalidation(`asset-quote:${code}`);
		return { date };
	});
}
