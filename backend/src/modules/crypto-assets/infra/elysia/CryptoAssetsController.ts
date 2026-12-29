import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireAdmin } from "~/modules/taxes/admin-access";
import {
	deleteCryptoAssetQuote,
	listCryptoAssetQuotes,
	saveCryptoAssetQuote,
} from "../../application/crypto-asset-quotes";
import { createCryptoAsset, listCryptoAssets, updateCryptoAsset } from "../../application/crypto-assets";
import {
	CreateCryptoAssetBody,
	CryptoAssetCode,
	CryptoAssetQuoteBody,
	CryptoAssetQuoteDate,
	CryptoAssetQuoteReturn,
	CryptoAssetReturn,
	UpdateCryptoAssetBody,
} from "../dto/crypto-asset";

const params = t.Object({ code: CryptoAssetCode });
const quoteParams = t.Object({ code: CryptoAssetCode, date: CryptoAssetQuoteDate });

export const CryptoAssetsController = new Elysia({ prefix: "/crypto-assets" })
	.get(
		"/",
		async ({ request }) => {
			await requireUserId(request);
			return listCryptoAssets();
		},
		{
			detail: { operationId: "getCryptoAssets", tags: ["CryptoAssets"] },
			response: t.Array(CryptoAssetReturn),
		},
	)
	.post(
		"/",
		async ({ request, body }) => {
			await requireAdmin(request);
			return createCryptoAsset(body);
		},
		{
			body: CreateCryptoAssetBody,
			detail: { operationId: "postCryptoAssets", tags: ["CryptoAssets"] },
			response: CryptoAssetReturn,
		},
	)
	.patch(
		"/:code",
		async ({ request, params: { code }, body }) => {
			await requireAdmin(request);
			return updateCryptoAsset(code, body);
		},
		{
			body: UpdateCryptoAssetBody,
			detail: { operationId: "patchCryptoAssetsByCode", tags: ["CryptoAssets"] },
			params,
			response: CryptoAssetReturn,
		},
	)
	.get(
		"/:code/quotes",
		async ({ request, params: { code } }) => {
			await requireAdmin(request);
			return listCryptoAssetQuotes(code);
		},
		{
			detail: { operationId: "getCryptoAssetsByCodeQuotes", tags: ["CryptoAssets"] },
			params,
			response: t.Array(CryptoAssetQuoteReturn),
		},
	)
	.put(
		"/:code/quotes/:date",
		async ({ request, params: { code, date }, body }) => {
			await requireAdmin(request);
			return saveCryptoAssetQuote(code, date, body);
		},
		{
			body: CryptoAssetQuoteBody,
			detail: { operationId: "putCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			response: CryptoAssetQuoteReturn,
		},
	)
	.delete(
		"/:code/quotes/:date",
		async ({ request, params: { code, date } }) => {
			await requireAdmin(request);
			return deleteCryptoAssetQuote(code, date);
		},
		{
			detail: { operationId: "deleteCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			response: t.Object({ date: t.String() }),
		},
	);
